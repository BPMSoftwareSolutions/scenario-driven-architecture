#pragma once

#include "json_value.hpp"
#include "scenario_kernel_execution.generated.hpp"

#include <cstddef>
#include <filesystem>
#include <functional>
#include <map>
#include <ostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace sda::platform {

class PlatformCapabilityError : public std::runtime_error {
 public:
  using std::runtime_error::runtime_error;
};

using SemanticHandler = std::function<JsonValue(const JsonValue&)>;

class AdmittedConsumerPlatform {
 public:
  AdmittedConsumerPlatform(
      std::map<std::string, JsonValue> schemas = {},
      std::map<std::string, SemanticHandler> authorities = {});

  JsonValue read_document(const std::filesystem::path& path) const;
  std::string canonicalize(const JsonValue& value) const;
  JsonValue admit_schema(const JsonValue& schema, const JsonValue& value) const;
  JsonValue project_transition(const JsonValue& binding, const JsonValue& value) const;
  JsonValue project_runtime(const JsonValue& authority) const;
  std::string deliver_interface(const std::string& encoded, const SemanticHandler& handler) const;
  void deliver_artifact(const JsonValue& value, std::ostream& output) const;
  std::string deliver_scenario_interface(
      const std::string& encoded,
      const sda::generated::Scenario& scenario,
      const std::string& execution_id);

  JsonValue admit_contract(const sda::generated::ContractReference& contract, const JsonValue& value) const;
  JsonValue execute_authority(const sda::execution::ExecutionAuthority& authority, const JsonValue& input) const;
  void observe(sda::execution::ExecutionStepObservation observation);
  const std::vector<sda::execution::ExecutionStepObservation>& observations() const;

 private:
  std::map<std::string, JsonValue> schemas_;
  std::map<std::string, SemanticHandler> authorities_;
  std::vector<sda::execution::ExecutionStepObservation> observations_;
};

class SemanticTransformationEngine {
 public:
  JsonValue transform(const JsonValue& expression, const JsonValue& input) const;
};

struct ArtifactReference {
  std::filesystem::path path;
  std::string sha256;
};

class AtomicFilesystemArtifactStore {
 public:
  ArtifactReference store(
      const std::vector<std::byte>& content,
      const std::filesystem::path& root,
      const std::vector<std::string>& segments) const;
};

}  // namespace sda::platform
