#pragma once

#include <optional>
#include <stdexcept>
#include <string>

#include "ordered_json.hpp"

namespace sda::graph {

class ArtifactStoreError : public std::runtime_error {
 public:
  using std::runtime_error::runtime_error;
};

// Provider boundary for sda-filesystem-artifact-store.v1. Materializes one
// artifact with same-directory atomic replacement, rejects escapes and symbolic
// links, and binds a content-addressed reference back into the carrier.
JsonValue store_artifact(const JsonValue& configuration, const JsonValue& input,
                         const JsonValue& context = JsonValue(),
                         const std::string& binding_url = std::string(),
                         std::optional<JsonValue> test_artifact_context = std::nullopt);

}  // namespace sda::graph
