#include "execution_graph_execution_provider.hpp"

#include <map>
#include <memory>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "contract_catalog_admission.hpp"
#include "execution_graph_mechanic_provider.hpp"
#include "execution_graph_overlay_provider.hpp"
#include "graph_normalizer.hpp"

namespace sda::graph {
namespace {

const char kNativeContractAdmission[] = "sda-schema-contract-admission.v1";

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

JsonValue resolve_plan(const JsonValue& input, const JsonValue& configuration) {
  const JsonValue* carrier = input.is_object() ? &input : nullptr;
  if (carrier != nullptr) {
    const JsonValue* declared_plan = member(*carrier, "plan");
    if (declared_plan != nullptr && declared_plan->is_object()) carrier = declared_plan;
  }
  if (carrier == nullptr) throw std::runtime_error("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING");
  const JsonValue* graph = member(*carrier, "canonicalGraph");
  if (graph == nullptr) graph = member(*carrier, "graph");
  if (graph == nullptr || !graph->is_object()) {
    throw std::runtime_error("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING");
  }
  const JsonValue* declared_digest = member(*carrier, "canonicalGraphDigest");
  const std::string digest = (declared_digest != nullptr && declared_digest->is_string())
                                 ? declared_digest->as_string()
                                 : canonical_graph_digest(*graph);

  const JsonValue* overlay = member(*carrier, "realizationOverlay");
  JsonValue built_overlay;
  if (overlay == nullptr || !overlay->is_object()) {
    const JsonValue* overlay_bindings = member(configuration, "overlayBindings");
    if (overlay_bindings == nullptr) overlay_bindings = member(configuration, "bindings");
    if (overlay_bindings == nullptr || !overlay_bindings->is_array()) {
      throw std::runtime_error("SEMANTIC_EXECUTION_GRAPH_OVERLAY_MISSING");
    }
    JsonValue::Array bindings = overlay_bindings->as_array();
    bool has_native = false;
    for (const JsonValue& entry : bindings) {
      if (text_of(&entry, "mechanicId") == kNativeContractAdmission) {
        has_native = true;
        break;
      }
    }
    if (!has_native) {
      JsonObject native_rule;
      native_rule.set("mechanicId", JsonValue(kNativeContractAdmission));
      native_rule.set("providerProfileId", JsonValue(kNativeContractAdmission));
      native_rule.set("providerProfileDigest", JsonValue("sha256:" + std::string(64, '0')));
      native_rule.set("implementationRef", JsonValue("kernel:native-contract-admission"));
      bindings.push_back(JsonValue(std::move(native_rule)));
    }
    JsonObject rule;
    rule.set("targetId", member(configuration, "targetId") != nullptr ? *member(configuration, "targetId")
                                                                      : JsonValue());
    rule.set("overlayId", member(configuration, "overlayId") != nullptr ? *member(configuration, "overlayId")
                                                                        : JsonValue());
    rule.set("bindings", JsonValue(std::move(bindings)));
    JsonObject overlay_input;
    overlay_input.set("canonicalGraph", *graph);
    overlay_input.set("canonicalGraphDigest", JsonValue(digest));
    built_overlay = build_semantic_execution_graph_overlay(JsonValue(std::move(rule)),
                                                           JsonValue(std::move(overlay_input)));
    overlay = &built_overlay;
  }

  JsonObject merged_overlay;
  for (const auto& [key, value] : overlay->as_object().entries()) merged_overlay.set(key, value);
  if (member(*overlay, "canonicalGraphDigest") == nullptr) {
    merged_overlay.set("canonicalGraphDigest", JsonValue(digest));
  }

  std::string target = text_of(carrier, "target");
  if (target.empty()) target = "node";
  JsonObject plan;
  plan.set("executionEmbodimentPlanType", JsonValue("consumer-execution-embodiment-plan.v3"));
  plan.set("target", JsonValue(target));
  plan.set("canonicalGraph", *graph);
  plan.set("canonicalGraphDigest", JsonValue(digest));
  plan.set("realizationOverlay", JsonValue(std::move(merged_overlay)));
  if (const JsonValue* contract_catalog = member(*carrier, "contractCatalog");
      contract_catalog != nullptr && contract_catalog->is_object()) {
    plan.set("contractCatalog", *contract_catalog);
  }
  return JsonValue(std::move(plan));
}

std::map<std::string, GraphProvider> resolve_providers(const JsonValue& plan,
                                                       const JsonValue& configuration,
                                                       const ExecutionProviderContext& context) {
  const JsonValue* overlay = member(plan, "realizationOverlay");
  const JsonValue* bindings = overlay != nullptr ? member(*overlay, "providerBindings") : nullptr;
  const JsonValue::Array* binding_list =
      (bindings != nullptr && bindings->is_array()) ? &bindings->as_array() : nullptr;
  bool native_required = false;
  bool native_only = binding_list != nullptr && !binding_list->empty();
  if (binding_list != nullptr) {
    for (const JsonValue& binding : *binding_list) {
      if (text_of(&binding, "providerProfileId") == kNativeContractAdmission) {
        native_required = true;
      } else {
        native_only = false;
      }
    }
  }

  std::map<std::string, GraphProvider> providers;
  if (!context.providers.empty()) {
    providers = context.providers;
  } else if (context.resolve_provider && binding_list != nullptr) {
    for (const JsonValue& binding : *binding_list) {
      providers[text_of(&binding, "providerProfileId")] =
          context.resolve_provider(binding, configuration);
    }
  } else if (!native_only) {
    throw std::runtime_error("SEMANTIC_EXECUTION_GRAPH_PROVIDER_RESOLUTION_MISSING");
  }
  if (native_required && providers.find(kNativeContractAdmission) == providers.end()) {
    providers[kNativeContractAdmission] = create_mechanic_provider();
  }
  return providers;
}

}  // namespace

JsonValue execute_semantic_execution_graph(const JsonValue& configuration, const JsonValue& input,
                                           const ExecutionProviderContext& context) {
  const JsonValue plan = resolve_plan(input, configuration);
  const std::map<std::string, GraphProvider> providers =
      resolve_providers(plan, configuration, context);
  const JsonValue* declared_input = input.is_object() ? member(input, "input") : nullptr;
  const JsonValue* case_input = declared_input;
  if (case_input == nullptr && context.has_root_input) case_input = &context.root_input;
  if (case_input == nullptr) case_input = &input;

  std::string root_execution_id = context.root_execution_id;
  if (root_execution_id.empty()) root_execution_id = text_of(&configuration, "rootExecutionId");

  std::unique_ptr<ContractCatalogAdmission> admission;
  if (!context.admit_contract) {
    const JsonValue* contract_catalog = member(plan, "contractCatalog");
    const JsonValue* contracts =
        contract_catalog != nullptr ? member(*contract_catalog, "contracts") : nullptr;
    if (contract_catalog != nullptr && contracts != nullptr && contracts->is_object() &&
        !contracts->as_object().empty()) {
      admission = std::make_unique<ContractCatalogAdmission>(*contract_catalog);
    }
  }

  SchedulerOptions options;
  options.providers = providers;
  options.rootExecutionId = root_execution_id;
  options.cancelled = context.cancelled;
  options.projectBinding = context.project_binding;
  if (context.admit_contract) {
    options.admitContract = context.admit_contract;
  } else if (admission) {
    const ContractCatalogAdmission* raw = admission.get();
    options.admitContract = [raw](const std::string& contract_id, const JsonValue& value,
                                  const std::string&, const std::string&) {
      return raw->admits(contract_id, value);
    };
  }
  return SemanticExecutionGraphScheduler(plan, std::move(options)).execute(*case_input);
}

}  // namespace sda::graph
