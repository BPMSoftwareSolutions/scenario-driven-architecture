#include "consumer_host.hpp"

#include <algorithm>
#include <cstddef>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "execution_graph_mechanic_provider.hpp"
#include "execution_graph_scheduler.hpp"

namespace sda::graph {
namespace {

const JsonValue* member(const JsonValue& value, std::string_view key) {
  if (!value.is_object()) return nullptr;
  return value.as_object().find(key);
}

std::string text_of(const JsonValue* value, std::string_view key,
                    const std::string& fallback = std::string()) {
  if (value == nullptr) return fallback;
  const JsonValue* found = member(*value, key);
  return (found != nullptr && found->is_string()) ? found->as_string() : fallback;
}

const JsonValue* object_or_null(const JsonValue* value) {
  return (value != nullptr && value->is_object()) ? value : nullptr;
}

std::string scenario_id_for_cell(const std::map<std::string, const JsonValue*>& cells,
                                 const std::string& cell_id) {
  const auto found = cells.find(cell_id);
  const JsonValue* cell = found == cells.end() ? nullptr : found->second;
  while (cell != nullptr && text_of(cell, "altitude") != "scenario") {
    const JsonValue* parent = member(*cell, "parentCellId");
    if (parent == nullptr || !parent->is_string()) {
      cell = nullptr;
      break;
    }
    const auto parent_found = cells.find(parent->as_string());
    cell = parent_found == cells.end() ? nullptr : parent_found->second;
  }
  if (cell == nullptr) return std::string();
  const std::string address = text_of(cell, "semanticAddress");
  const auto marker = address.rfind("/scenario/");
  return marker == std::string::npos ? std::string() : address.substr(marker + 10);
}

std::map<std::string, std::string> fixture_terminal_cells(
    const JsonValue& graph, const std::map<std::string, const JsonValue*>& cells) {
  std::map<std::string, const JsonValue*> decompositions;
  if (const JsonValue* declared = member(graph, "decompositions")) {
    for (const JsonValue& decomposition : declared->as_array()) {
      decompositions[text_of(&decomposition, "parentCellId")] = &decomposition;
    }
  }
  std::map<std::string, std::string> result;
  for (const auto& [cell_id, cell] : cells) {
    if (text_of(cell, "altitude") != "scenario") continue;
    std::string cursor = cell_id;
    const auto found = decompositions.find(cell_id);
    if (found != decompositions.end()) {
      const JsonValue* exits = member(*found->second, "exitCellIds");
      if (exits != nullptr && exits->is_array() && !exits->as_array().empty()) {
        const JsonValue& last = exits->as_array().back();
        if (last.is_string()) cursor = last.as_string();
      }
    }
    const std::string scenario_id = scenario_id_for_cell(cells, cell_id);
    if (!scenario_id.empty()) result[cursor] = scenario_id;
  }
  return result;
}

JsonValue fixture_port_output(const std::string& port_id, const JsonValue& declared,
                              const JsonValue& input) {
  const JsonValue* selected = &declared;
  if (declared.is_object()) {
    const JsonValue* by_carrier = member(declared, "byCarrierType");
    if (by_carrier != nullptr && by_carrier->is_object()) {
      const JsonValue* carrier_type = member(input, "carrierType");
      if (carrier_type != nullptr && carrier_type->is_string()) {
        const JsonValue* candidate = by_carrier->as_object().find(carrier_type->as_string());
        if (candidate != nullptr) selected = candidate;
      }
    }
  }
  if (selected == nullptr || !selected->is_object()) {
    throw std::runtime_error("FIXTURE_PORT_OUTCOME_INVALID: '" + port_id + "'.");
  }
  const std::string status = text_of(selected, "status");
  if (status == "FAILURE") {
    const JsonValue* error = member(*selected, "error");
    const std::string code = text_of(error, "code");
    throw std::runtime_error(code.empty() ? "FIXTURE_PORT_FAILURE: '" + port_id + "'." : code);
  }
  if (const JsonValue* output = member(*selected, "output")) return *output;
  if (member(*selected, "status") == nullptr) return *selected;
  throw std::runtime_error("FIXTURE_PORT_OUTPUT_MISSING: '" + port_id + "'.");
}

JsonValue resolve_fixture_graph_value(const JsonValue& value, const JsonValue& catalog,
                                      std::vector<std::string> stack) {
  if (value.is_array()) {
    JsonValue::Array result;
    result.reserve(value.as_array().size());
    for (const JsonValue& item : value.as_array()) {
      result.push_back(resolve_fixture_graph_value(item, catalog, stack));
    }
    return JsonValue(std::move(result));
  }
  if (!value.is_object()) return value;
  if (value.as_object().size() == 1) {
    const JsonValue* reference = member(value, "$fixtureRef");
    if (reference != nullptr && reference->is_string()) {
      const std::string name = reference->as_string();
      const JsonValue* referenced =
          catalog.is_object() ? catalog.as_object().find(name) : nullptr;
      if (referenced == nullptr) {
        throw std::runtime_error("FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '" + name + "'.");
      }
      if (std::find(stack.begin(), stack.end(), name) != stack.end()) {
        std::string chain;
        for (const std::string& item : stack) chain += item + " -> ";
        chain += name;
        throw std::runtime_error("FIXTURE_GRAPH_OUTCOME_REFERENCE_CYCLE: '" + chain + "'.");
      }
      stack.push_back(name);
      return resolve_fixture_graph_value(*referenced, catalog, std::move(stack));
    }
  }
  JsonObject result;
  for (const auto& [key, item] : value.as_object().entries()) {
    result.set(key, resolve_fixture_graph_value(item, catalog, stack));
  }
  return JsonValue(std::move(result));
}

}  // namespace

JsonValue execute_graph_plan(const JsonValue& application, const JsonValue& input,
                             const GraphConsumerOptions& options) {
  const JsonValue* plan = member(application, "plan");
  if (plan == nullptr || !plan->is_object()) {
    throw std::runtime_error("CONSUMER_EXECUTION_PLAN_REQUIRED");
  }
  const JsonValue* graph = member(*plan, "canonicalGraph");
  const JsonValue* overlay = member(*plan, "realizationOverlay");
  if (graph == nullptr || !graph->is_object() || overlay == nullptr || !overlay->is_object()) {
    throw std::runtime_error("CONSUMER_EXECUTION_PLAN_REQUIRED");
  }

  std::map<std::string, const JsonValue*> cells;
  if (const JsonValue* declared_cells = member(*graph, "cells")) {
    for (const JsonValue& cell : declared_cells->as_array()) {
      cells[text_of(&cell, "cellId")] = &cell;
    }
  }
  const std::map<std::string, std::string> terminal_cells = fixture_terminal_cells(*graph, cells);

  const JsonValue* graph_outcomes = object_or_null(&options.graphOutcomes);
  const JsonValue* graph_outcome_catalog = object_or_null(&options.graphOutcomeCatalog);
  const JsonValue* port_outcomes = object_or_null(&options.portOutcomes);
  const JsonValue empty_object = JsonValue(JsonObject{});
  if (graph_outcome_catalog == nullptr) graph_outcome_catalog = &empty_object;
  const JsonValue* root_input = &input;
  auto occurrence_by_key = std::make_shared<std::map<std::string, int>>();

  PlatformEffectHost effect_host;
  effect_host.effects = options.effects;
  effect_host.invoke_platform_effect = options.platformEffectDispatcher;
  effect_host.effect_context = options.effectContext;
  const GraphProvider effect_provider = create_platform_effect_provider(std::move(effect_host));
  const GraphProvider mechanic_provider = create_mechanic_provider();

  GraphProvider provider = [&, effect_provider, mechanic_provider, occurrence_by_key](
                               const JsonValue& admitted_input,
                               const ExecutionContext& context) -> ProviderOutcome {
    const auto cell_found = cells.find(context.cellId);
    const JsonValue* cell = cell_found == cells.end() ? nullptr : cell_found->second;
    const auto terminal_found = terminal_cells.find(context.cellId);
    const std::string scenario_id =
        terminal_found == terminal_cells.end() ? std::string() : terminal_found->second;
    const JsonValue* configuration = context.configuration;

    std::string port_id;
    if (configuration != nullptr && text_of(configuration, "kind") == "invoke-port") {
      port_id = text_of(configuration, "portId");
    }
    if (port_id.empty() && cell != nullptr) {
      const std::string address = text_of(cell, "semanticAddress");
      const auto marker = address.find("#/");
      port_id = marker == std::string::npos ? address : address.substr(0, marker);
    }

    const JsonValue* declared =
        (!scenario_id.empty() && graph_outcomes != nullptr)
            ? (graph_outcomes->is_object() ? graph_outcomes->as_object().find(scenario_id) : nullptr)
            : nullptr;
    JsonValue declared_storage;
    if (declared == nullptr && port_outcomes != nullptr && !port_id.empty() && port_outcomes->is_object()) {
      const JsonValue* port_declared = port_outcomes->as_object().find(port_id);
      if (port_declared != nullptr) {
        JsonObject wrapper;
        wrapper.set("outcomeValue", fixture_port_output(port_id, *port_declared, admitted_input));
        declared_storage = JsonValue(std::move(wrapper));
        declared = &declared_storage;
      }
    }
    if (declared != nullptr) {
      const std::string occurrence_key = scenario_id.empty() ? port_id : scenario_id;
      const int occurrence = (*occurrence_by_key)[occurrence_key]++;
      const JsonValue* selected = declared;
      if (declared->is_array()) {
        const JsonValue::Array& candidates = declared->as_array();
        if (candidates.empty()) {
          throw std::runtime_error("FIXTURE_GRAPH_OUTCOME_INVALID: '" + occurrence_key + "'.");
        }
        const std::size_t index =
            std::min<std::size_t>(static_cast<std::size_t>(occurrence), candidates.size() - 1);
        selected = &candidates[index];
      }
      if (selected == nullptr || !selected->is_object()) {
        throw std::runtime_error("FIXTURE_GRAPH_OUTCOME_INVALID: '" + occurrence_key + "'.");
      }
      const JsonValue* referenced = nullptr;
      const JsonValue* outcome_ref = member(*selected, "outcomeRef");
      if (outcome_ref != nullptr && outcome_ref->is_string()) {
        referenced = graph_outcome_catalog->is_object()
                         ? graph_outcome_catalog->as_object().find(outcome_ref->as_string())
                         : nullptr;
        if (referenced == nullptr) {
          throw std::runtime_error("FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '" +
                                   outcome_ref->as_string() + "'.");
        }
      }
      const JsonValue* fixture_value = member(*selected, "outcomeValue");
      if (fixture_value == nullptr) fixture_value = referenced;
      if (fixture_value == nullptr) {
        if (root_input != nullptr && root_input->is_object()) {
          fixture_value = root_input;
        } else {
          fixture_value = &admitted_input;
        }
      }
      JsonValue resolved =
          resolve_fixture_graph_value(*fixture_value, *graph_outcome_catalog, {});
      ProviderOutcome outcome;
      outcome.outcomeValue = std::move(resolved);
      const JsonValue* variant = member(*selected, "outcomeVariant");
      if (variant != nullptr && variant->is_string()) outcome.outcomeVariant = variant->as_string();
      const JsonValue* disposition = member(*selected, "disposition");
      if (disposition != nullptr && disposition->is_string()) {
        outcome.disposition = disposition->as_string();
      }
      return outcome;
    }

    if (configuration != nullptr && configuration->is_object() &&
        text_of(configuration, "kind") == "invoke-port") {
      const JsonValue* source_binding = member(*configuration, "binding");
      if (source_binding != nullptr && source_binding->is_object()) {
        const JsonValue* binding_configuration = member(*source_binding, "configuration");
        const std::string operation_kind = text_of(binding_configuration, "operationKind");
        if (!operation_kind.empty() && operation_kind != "invoke-port") {
          if (!options.platformEffectDispatcher) {
            throw std::runtime_error("MISSING_SDA_PLATFORM_CAPABILITY: '" + operation_kind + "'.");
          }
          return ProviderOutcome{
              options.platformEffectDispatcher(operation_kind, admitted_input,
                                               binding_configuration != nullptr
                                                   ? *binding_configuration
                                                   : JsonValue(JsonObject{})),
              std::nullopt, std::nullopt};
        }
        // A bound transformation declares the expression its port evaluates: the
        // mechanic provider evaluates it as the port's cell, so an admitted input
        // answers the value it computes and a declared refuse it reaches fails the
        // cell (conformance/suites/consumer-graph-execution.v1.json).
        if (text_of(source_binding, "platformCapabilityId") == "sda-authority-transformation-port.v1") {
          return mechanic_provider(admitted_input, context);
        }
        return effect_provider(admitted_input, context);
      }
    }

    return mechanic_provider(admitted_input, context);
  };

  std::map<std::string, GraphProvider> providers;
  if (const JsonValue* bindings = member(*overlay, "providerBindings")) {
    for (const JsonValue& binding : bindings->as_array()) {
      providers[text_of(&binding, "providerProfileId")] = provider;
    }
  }

  std::shared_ptr<ContractCatalogAdmission> owned_admission;
  const ContractCatalogAdmission* admission = options.contractAdmission;
  if (admission == nullptr) {
    const JsonValue* contract_catalog = member(*plan, "contractCatalog");
    owned_admission = std::make_shared<ContractCatalogAdmission>(
        contract_catalog != nullptr ? *contract_catalog : JsonValue());
    admission = owned_admission.get();
  }

  SchedulerOptions scheduler_options;
  scheduler_options.providers = std::move(providers);
  scheduler_options.rootExecutionId = options.rootExecutionId;
  scheduler_options.cancelled = options.cancelled;
  scheduler_options.admitContract =
      [admission](const std::string& contract_id, const JsonValue& value, const std::string&,
                  const std::string&) { return admission->admits(contract_id, value); };
  scheduler_options.projectBinding =
      [&](const std::string& binding_authority_id, const JsonValue& value,
          const BindingContext& context) -> JsonValue {
    const JsonValue* authorities = member(*plan, "bindingAuthorities");
    const JsonValue* authority = nullptr;
    if (authorities != nullptr && authorities->is_array()) {
      for (const JsonValue& candidate : authorities->as_array()) {
        if (text_of(&candidate, "id") == binding_authority_id) {
          authority = &candidate;
          break;
        }
      }
    }
    if (authority == nullptr) {
      throw std::runtime_error("EDGE_BINDING_AUTHORITY_MISSING: '" + binding_authority_id + "'.");
    }
    const JsonValue* source_binding = member(*authority, "binding");
    if (source_binding == nullptr || !source_binding->is_object()) {
      throw std::runtime_error("EDGE_BINDING_REALIZATION_MISSING: '" + binding_authority_id + "'.");
    }
    const std::string platform_capability_id = text_of(source_binding, "platformCapabilityId");
    const auto projector = options.stateProjections.find(platform_capability_id);
    if (projector == options.stateProjections.end()) {
      throw std::runtime_error("MISSING_SDA_PLATFORM_CAPABILITY: '" + platform_capability_id + "'.");
    }
    JsonObject binding;
    binding.set("bindingId", JsonValue("projection:" + binding_authority_id));
    binding.set("mechanicType", JsonValue("state-projection"));
    binding.set("providerCapabilityId", JsonValue(platform_capability_id));
    binding.set("configuration", member(*source_binding, "configuration") != nullptr
                                     ? *member(*source_binding, "configuration")
                                     : JsonValue(JsonObject{}));
    JsonObject projection_context;
    projection_context.set("rootInput", *root_input);
    projection_context.set("rootExecutionId", JsonValue(context.rootExecutionId));
    projection_context.set("sourceCellExecutionId", JsonValue(context.sourceCellExecutionId));
    return projector->second(JsonValue(std::move(binding)), value,
                             JsonValue(std::move(projection_context)));
  };

  const JsonValue graph_result =
      SemanticExecutionGraphScheduler(*plan, std::move(scheduler_options)).execute(input);

  JsonValue::Array executions;
  if (const JsonValue* testimony = member(graph_result, "cellTestimony")) {
    for (const JsonValue& item : testimony->as_array()) {
      if (text_of(&item, "cellAltitude") != "scenario") continue;
      JsonObject execution;
      execution.set("executionId", member(item, "cellExecutionId") != nullptr
                                       ? *member(item, "cellExecutionId")
                                       : JsonValue());
      execution.set("rootExecutionId", member(item, "rootExecutionId") != nullptr
                                           ? *member(item, "rootExecutionId")
                                           : JsonValue());
      execution.set("parentExecutionId", member(item, "parentCellExecutionId") != nullptr
                                             ? *member(item, "parentCellExecutionId")
                                             : JsonValue());
      execution.set("scenarioId", JsonValue(scenario_id_for_cell(cells, text_of(&item, "cellId"))));
      execution.set("disposition", member(item, "disposition") != nullptr ? *member(item, "disposition")
                                                                          : JsonValue());
      execution.set("outcome", JsonValue());
      executions.push_back(JsonValue(std::move(execution)));
    }
  }

  const std::string disposition = text_of(&graph_result, "disposition");
  JsonObject result;
  result.set("disposition", JsonValue(disposition == "completed" ? "terminated" : disposition));
  result.set("outcome", member(graph_result, "outcome") != nullptr ? *member(graph_result, "outcome")
                                                                   : JsonValue());
  result.set("executions", JsonValue(std::move(executions)));
  result.set("observations", JsonValue(JsonValue::Array{}));
  result.set("graphExecution", graph_result);
  return JsonValue(std::move(result));
}

}  // namespace sda::graph
