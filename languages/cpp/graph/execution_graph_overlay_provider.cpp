#include "execution_graph_overlay_provider.hpp"

#include <map>
#include <stdexcept>
#include <string>
#include <utility>

#include "graph_normalizer.hpp"

namespace sda::graph {
namespace {

const JsonValue* member(const JsonValue& value, std::string_view key) {
  if (!value.is_object()) return nullptr;
  return value.as_object().find(key);
}

std::string text_of(const JsonValue* value, std::string_view key) {
  if (value == nullptr) return std::string();
  const JsonValue* found = member(*value, key);
  return (found != nullptr && found->is_string()) ? found->as_string() : std::string();
}

const JsonValue* graph_of(const JsonValue& input) {
  if (!input.is_object()) return nullptr;
  if (const JsonValue* graph = member(input, "canonicalGraph")) return graph;
  if (const JsonValue* graph = member(input, "graph")) return graph;
  if (const JsonValue* plan = member(input, "plan")) return member(*plan, "canonicalGraph");
  return nullptr;
}

}  // namespace

JsonValue build_semantic_execution_graph_overlay(const JsonValue& configuration,
                                                 const JsonValue& input) {
  const JsonValue* graph = graph_of(input);
  if (graph == nullptr || !graph->is_object()) {
    throw std::runtime_error("SEMANTIC_EXECUTION_GRAPH_OVERLAY_GRAPH_MISSING");
  }
  const JsonValue* declared_digest = member(input, "canonicalGraphDigest");
  const std::string digest =
      (declared_digest != nullptr && declared_digest->is_string())
          ? declared_digest->as_string()
          : canonical_graph_digest(*graph);
  std::string target_id = text_of(&configuration, "targetId");
  if (target_id.empty()) target_id = text_of(&input, "targetId");
  if (target_id.empty()) target_id = "node";

  const JsonValue* bindings = member(configuration, "bindings");
  if (bindings == nullptr || !bindings->is_array()) {
    throw std::runtime_error("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDINGS_MISSING");
  }
  std::map<std::string, const JsonValue*> by_mechanic;
  for (const JsonValue& entry : bindings->as_array()) {
    by_mechanic[text_of(&entry, "mechanicId")] = &entry;
  }

  JsonValue::Array provider_bindings;
  const JsonValue* slots = member(*graph, "requiredProviderSlots");
  if (slots != nullptr && slots->is_array()) {
    for (const JsonValue& slot : slots->as_array()) {
      const std::string mechanic_id = text_of(&slot, "mechanicId");
      const auto rule = by_mechanic.find(mechanic_id);
      if (rule == by_mechanic.end()) {
        throw std::runtime_error("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING: '" +
                                 mechanic_id + "'");
      }
      JsonObject binding;
      binding.set("slotId", member(slot, "slotId") != nullptr ? *member(slot, "slotId") : JsonValue());
      binding.set("cellId", member(slot, "cellId") != nullptr ? *member(slot, "cellId") : JsonValue());
      binding.set("mechanicId",
                  member(slot, "mechanicId") != nullptr ? *member(slot, "mechanicId") : JsonValue());
      binding.set("providerProfileId", member(*rule->second, "providerProfileId") != nullptr
                                          ? *member(*rule->second, "providerProfileId")
                                          : JsonValue());
      binding.set("providerProfileDigest", member(*rule->second, "providerProfileDigest") != nullptr
                                              ? *member(*rule->second, "providerProfileDigest")
                                              : JsonValue());
      binding.set("implementationRef", member(*rule->second, "implementationRef") != nullptr
                                           ? *member(*rule->second, "implementationRef")
                                           : JsonValue());
      provider_bindings.push_back(JsonValue(std::move(binding)));
    }
  }

  std::string overlay_id = text_of(&configuration, "overlayId");
  if (overlay_id.empty()) {
    overlay_id = "overlay:" + text_of(graph, "graphId") + ":" + target_id;
  }
  JsonObject overlay;
  overlay.set("overlayType", JsonValue("execution-graph-realization-overlay.v1"));
  overlay.set("overlayId", JsonValue(overlay_id));
  overlay.set("graphId", member(*graph, "graphId") != nullptr ? *member(*graph, "graphId") : JsonValue());
  overlay.set("canonicalGraphDigest", JsonValue(digest));
  overlay.set("targetId", JsonValue(target_id));
  overlay.set("providerBindings", JsonValue(std::move(provider_bindings)));
  overlay.set("physicalCells", JsonValue(JsonValue::Array{}));
  overlay.set("physicalEdges", JsonValue(JsonValue::Array{}));
  return JsonValue(std::move(overlay));
}

}  // namespace sda::graph
