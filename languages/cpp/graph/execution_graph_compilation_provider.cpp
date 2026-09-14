#include "execution_graph_compilation_provider.hpp"

#include <stdexcept>
#include <string>
#include <utility>

#include "execution_graph_compiler.hpp"
#include "graph_normalizer.hpp"

namespace sda::graph {
namespace {

const JsonValue* member(const JsonValue& value, std::string_view key) {
  if (!value.is_object()) return nullptr;
  return value.as_object().find(key);
}

bool has_capability_scenarios(const JsonValue& input) {
  if (!input.is_object()) return false;
  const JsonValue* capability = member(input, "capability");
  const JsonValue* scenarios = member(input, "scenarios");
  return capability != nullptr && capability->is_object() &&
         member(*capability, "capabilityId") != nullptr &&
         member(*capability, "capabilityId")->is_string() && scenarios != nullptr &&
         scenarios->is_array();
}

}  // namespace

JsonValue compilation_sources(const JsonValue& input) {
  if (has_capability_scenarios(input)) return input;
  if (!input.is_object()) {
    throw std::runtime_error("SEMANTIC_EXECUTION_GRAPH_COMPILATION_INPUT_INVALID");
  }
  const JsonValue* authority_graph = member(input, "authorityGraph");
  const JsonValue& graph =
      (authority_graph != nullptr && authority_graph->is_object()) ? *authority_graph : input;
  const JsonValue* capability = member(input, "capability");
  const JsonValue* capability_id =
      (capability != nullptr && capability->is_object()) ? member(*capability, "capabilityId")
                                                         : member(input, "capabilityId");
  const JsonValue* root_scenario_id = member(graph, "rootScenarioId");
  const JsonValue* scenarios = member(graph, "scenarios");
  if (capability_id == nullptr || !capability_id->is_string() || root_scenario_id == nullptr ||
      !root_scenario_id->is_string() || scenarios == nullptr || !scenarios->is_array()) {
    throw std::runtime_error("SEMANTIC_EXECUTION_GRAPH_COMPILATION_INPUT_INVALID");
  }
  JsonObject declared_capability;
  declared_capability.set("capabilityId", *capability_id);
  declared_capability.set("rootScenarioId", *root_scenario_id);
  JsonObject sources;
  sources.set("capability", JsonValue(std::move(declared_capability)));
  sources.set("scenarios", *scenarios);
  const JsonValue* transitions = member(graph, "transitions");
  sources.set("transitions", transitions != nullptr ? *transitions : JsonValue(JsonValue::Array{}));
  const JsonValue* execution_authorities = member(graph, "executionAuthorities");
  sources.set("executionAuthorities", execution_authorities != nullptr
                                          ? *execution_authorities
                                          : JsonValue(JsonValue::Array{}));
  const JsonValue* interface_authority = member(graph, "interfaceAuthority");
  sources.set("interfaceAuthority", interface_authority != nullptr ? *interface_authority
                                                                   : JsonValue());
  for (const char* key : {"scenarioOutcomes", "edgeGroups", "recurrenceAuthorities"}) {
    if (const JsonValue* value = member(graph, key)) sources.set(key, *value);
  }
  const JsonValue* transformations = member(graph, "semanticTransformations");
  if (transformations == nullptr) transformations = member(input, "semanticTransformations");
  if (transformations != nullptr) sources.set("semanticTransformations", *transformations);
  const JsonValue* source_refs = member(graph, "sourceRefs");
  if (source_refs == nullptr) source_refs = member(input, "sourceRefs");
  if (source_refs != nullptr) sources.set("sourceRefs", *source_refs);
  if (const JsonValue* authority_digest = member(input, "authorityDigest")) {
    sources.set("authorityDigest", *authority_digest);
  }
  return JsonValue(std::move(sources));
}

JsonValue compile_semantic_execution_graph(const JsonValue& configuration, const JsonValue& input) {
  (void)configuration;
  const ExecutionGraphCompilation compiled = SemanticExecutionGraphCompiler().compile(
      compilation_sources(input));
  JsonObject result;
  result.set("graph", compiled.graph);
  result.set("sourceMap", compiled.sourceMap);
  result.set("canonicalGraph", compiled.graph);
  result.set("canonicalGraphDigest", JsonValue(canonical_graph_digest(compiled.graph)));
  if (const JsonValue* declared_input = member(input, "input")) {
    result.set("input", *declared_input);
  }
  return JsonValue(std::move(result));
}

}  // namespace sda::graph
