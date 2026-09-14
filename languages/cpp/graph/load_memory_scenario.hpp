#pragma once

#include <functional>
#include <stdexcept>
#include <string>
#include <vector>

#include "ordered_json.hpp"

namespace sda::graph {

class MemoryScenarioError : public std::runtime_error {
 public:
  using std::runtime_error::runtime_error;
};

struct MemoryFile {
  std::string relative_path;
  std::string content;
  std::string digest;
};

struct MemoryReceipt {
  std::string base;
  std::string scenario_id;
};

struct MemoryAdmittedDependency {
  std::string name;
  std::string version;
};

struct MemoryPlan {
  std::vector<MemoryFile> files;
  std::vector<MemoryReceipt> receipts;
  std::string selected_scenario_id;
  std::vector<MemoryAdmittedDependency> admitted_external_dependencies;
};

struct MemoryResourceAccess {
  std::string kind;
  std::string id;
  std::string digest;
  std::string specifier;
  std::string version;
};

struct MemoryModuleEvidence {
  std::string id;
  std::string digest;
};

struct MemoryExternalDependency {
  std::string name;
  std::string version;
};

struct MemoryScenario {
  std::function<JsonValue(const JsonValue&)> create_scenario;
  std::vector<MemoryResourceAccess> accesses;
  std::vector<MemoryModuleEvidence> modules;
  std::vector<MemoryExternalDependency> external_dependencies;
};

// In-memory loading provider for a native C++ scenario body.
//
// The C++ embodiment cannot interpret source, so the boundary is: the body is a
// set of files carried in plan.files under a `/body/` segment. Files are
// materialized into a temporary directory and a generated harness is compiled
// with the configured `SDA_CXX` compiler (default `c++`). The harness includes
// `composition.hpp`, reads the context JSON object from stdin and writes the
// JSON result of `Composition::create_scenario(context)` to stdout. The
// returned `create_scenario` serializes its argument, invokes the harness and
// parses the JSON response, so callers still exchange `JsonValue` objects.
// Declared external dependencies are read from a `/body/CMakeLists.txt`
// `find_package` listing when present; otherwise none are declared. This is not
// a security sandbox or an admitted replacement for the estate execution
// surface.
MemoryScenario load_memory_scenario(const MemoryPlan& plan);

}  // namespace sda::graph
