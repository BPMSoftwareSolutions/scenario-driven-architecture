#include "consumer_platform.hpp"

#include <unistd.h>

#include <cstddef>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

using sda::generated::ContractReference;
using sda::generated::Scenario;
using sda::generated::ScenarioEvent;
using sda::generated::ScenarioInput;
using sda::generated::ScenarioOutcome;
using sda::platform::AdmittedConsumerPlatform;
using sda::platform::AtomicFilesystemArtifactStore;
using sda::platform::JsonValue;
using sda::platform::SemanticTransformationEngine;
using sda::platform::canonicalize_json;
using sda::platform::read_json;

void require(bool condition, const std::string& message) {
  if (!condition) throw std::runtime_error(message);
}

JsonValue string_object_schema(const std::string& property) {
  return JsonValue::Object{
      {"type", "object"},
      {"required", JsonValue::Array{property}},
      {"additionalProperties", false},
      {"properties", JsonValue::Object{
          {property, JsonValue::Object{{"type", "string"}, {"minLength", 1}}}}}};
}

void physical_mechanics(const std::filesystem::path& repository_root) {
  AdmittedConsumerPlatform platform;
  const auto document = platform.read_document(repository_root / "conformance/corpus/execution/happy-path.json");
  require(document.member("fixtureId").as_string() == "scenario-execution.happy-path.v1", "contract document reading failed");

  const JsonValue unordered = JsonValue::Object{{"z", 1}, {"a", JsonValue::Object{{"y", 2}}}};
  require(platform.canonicalize(unordered) == R"({"a":{"y":2},"z":1})", "canonicalization failed");

  const auto schema = string_object_schema("value");
  const JsonValue value = JsonValue::Object{{"value", "accepted"}};
  require(canonicalize_json(platform.admit_schema(schema, value)) == R"({"value":"accepted"})", "schema admission failed");
  require(canonicalize_json(platform.project_transition(JsonValue::Object{{"output", JsonValue::Object{{"next", 1}}}}, value)) == R"({"next":1})", "transition projection failed");
  require(canonicalize_json(platform.project_runtime(JsonValue::Object{{"runtime", "authority"}})) == R"({"runtime":"authority"})", "runtime projection failed");

  const auto delivered = platform.deliver_interface(R"({"value":1})", [](const JsonValue& input) {
    return JsonValue::Object{{"result", input.member("value").as_number() + 1}};
  });
  require(delivered == R"({"result":2})", "interface delivery failed");
  std::ostringstream artifact;
  platform.deliver_artifact(JsonValue::Object{{"result", 2}}, artifact);
  require(artifact.str() == "{\"result\":2}\n", "artifact result delivery failed");

  try {
    platform.admit_schema(JsonValue::Object{{"$ref", "other.v1"}}, JsonValue::Object{});
    throw std::runtime_error("unsupported schema mechanic did not fail closed");
  } catch (const sda::platform::PlatformCapabilityError&) {
  }
}

void zero_code_circuit(const std::filesystem::path& repository_root) {
  const Scenario scenario{
      .scenario_id = "delivery.scenario",
      .input = ScenarioInput{
          .input_id = "delivery.input",
          .contract = ContractReference{.contract_id = "delivery.input.v1"}},
      .event = ScenarioEvent{
          .event_id = "delivery.event",
          .execution_authority_id = "delivery.authority.v1"},
      .outcome = ScenarioOutcome{
          .outcome_id = "delivery.outcome",
          .contract = ContractReference{.contract_id = "delivery.outcome.v1"},
          .terminal = false}};
  AdmittedConsumerPlatform platform(
      {{"delivery.input.v1", string_object_schema("value")}, {"delivery.outcome.v1", string_object_schema("result")}},
      {{"delivery.authority.v1", [](const JsonValue& input) {
        return JsonValue::Object{{"result", input.member("value")}};
      }}});
  const auto delivered = platform.deliver_scenario_interface(R"({"value":"accepted"})", scenario, "delivery.execution");
  require(delivered == R"({"disposition":"completed","outcome":{"result":"accepted"}})", "scenario interface delivery failed");

  std::vector<std::string> canonical_steps;
  const auto vector_document = read_json(repository_root / "kernel/contracts/execution/scenario-kernel-execution-vector.json");
  for (const auto& step : vector_document.member("steps").as_array()) {
    canonical_steps.push_back(step.member("stepId").as_string());
  }
  require(platform.observations().size() == canonical_steps.size(),
      "telemetry observation count failed: observed " + std::to_string(platform.observations().size()) +
      ", expected " + std::to_string(canonical_steps.size()));
  for (std::size_t index = 0; index < canonical_steps.size(); index += 1) {
    require(platform.observations()[index].step_id == canonical_steps[index], "telemetry execution lineage failed");
  }
}

void authority_transformation() {
  const JsonValue expression = JsonValue::Object{
      {"op", "map"},
      {"from", JsonValue::Object{{"op", "path"}, {"from", "input"}, {"path", "items"}}},
      {"as", "item"},
      {"value", JsonValue::Object{{"op", "path"}, {"from", "item"}, {"path", "value"}}}};
  const JsonValue input = JsonValue::Object{{"items", JsonValue::Array{
      JsonValue::Object{{"value", "a"}}, JsonValue::Object{{"value", "b"}}}}};
  require(canonicalize_json(SemanticTransformationEngine{}.transform(expression, input)) == R"(["a","b"])", "authority transformation failed");
  try {
    SemanticTransformationEngine{}.transform(JsonValue::Object{{"op", "unknown"}}, JsonValue::Object{});
    throw std::runtime_error("unknown transformation did not fail closed");
  } catch (const sda::platform::PlatformCapabilityError&) {
  }
}

void durable_artifact() {
  const auto root = std::filesystem::temp_directory_path() / ("sda-cpp-platform-" + std::to_string(getpid()));
  std::filesystem::remove_all(root);
  const std::string text = "artifact-content";
  std::vector<std::byte> content;
  content.reserve(text.size());
  for (const unsigned char character : text) content.push_back(static_cast<std::byte>(character));
  const auto reference = AtomicFilesystemArtifactStore{}.store(content, root, {"artifacts", "result.txt"});
  std::ifstream stream(reference.path, std::ios::binary);
  std::ostringstream observed;
  observed << stream.rdbuf();
  require(observed.str() == text, "durable artifact content failed");
  require(reference.sha256 == "e7ba55ec4b1cbb1e2a7f7c8a959e545f4db0230bf1e0a84396990601a1cd63ed", "durable artifact digest failed");
  std::filesystem::remove_all(root);
}

}  // namespace

int main(int argc, char* argv[]) {
  try {
    require(argc == 2, "expected repository-root path");
    const std::filesystem::path repository_root(argv[1]);
    physical_mechanics(repository_root);
    zero_code_circuit(repository_root);
    authority_transformation();
    durable_artifact();
    std::cout << "CPP CONSUMER PLATFORM: tests 4, pass 4, fail 0\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << "CPP CONSUMER PLATFORM: tests 4, pass 0, fail 1: " << error.what() << '\n';
    return 1;
  }
}
