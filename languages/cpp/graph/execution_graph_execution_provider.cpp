#include "execution_graph_execution_provider.hpp"

#include <stdexcept>
#include <string>
#include <utility>

#include "execution_graph_overlay_provider.hpp"
#include "graph_normalizer.hpp"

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
    JsonObject rule;
    rule.set("targetId", member(configuration, "targetId") != nullptr ? *member(configuration, "targetId")
                                                                      : JsonValue());
    rule.set("overlayId", member(configuration, "overlayId") != nullptr ? *member(configuration, "overlayId")
                                                                        : JsonValue());
    rule.set("bindings", *overlay_bindings);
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
  return JsonValue(std::move(plan));
}

std::map<std::string, GraphProvider> resolve_providers(const JsonValue& plan,
                                                       const JsonValue& configuration,
                                                       const ExecutionProviderContext& context) {
  if (!context.providers.empty()) return context.providers;
  const JsonValue* overlay = member(plan, "realizationOverlay");
  const JsonValue* bindings = overlay != nullptr ? member(*overlay, "providerBindings") : nullptr;
  if (context.resolve_provider && bindings != nullptr && bindings->is_array()) {
    std::map<std::string, GraphProvider> providers;
    for (const JsonValue& binding : bindings->as_array()) {
      providers[text_of(&binding, "providerProfileId")] = context.resolve_provider(binding, configuration);
    }
    return providers;
  }
  throw std::runtime_error("SEMANTIC_EXECUTION_GRAPH_PROVIDER_RESOLUTION_MISSING");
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

  SchedulerOptions options;
  options.providers = providers;
  options.rootExecutionId = root_execution_id;
  options.cancelled = context.cancelled;
  options.admitContract = context.admit_contract;
  options.projectBinding = context.project_binding;
  return SemanticExecutionGraphScheduler(plan, std::move(options)).execute(*case_input);
}

}  // namespace sda::graph
