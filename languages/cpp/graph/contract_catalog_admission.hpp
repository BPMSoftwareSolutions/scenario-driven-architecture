#pragma once

#include <map>
#include <set>
#include <string>

#include "ordered_json.hpp"

namespace sda::graph {

// Projected-consumer contract admission over a compiled plan's contractCatalog.
// Resolves schema aliases and $ref, verifies declared digests, supplies the
// platform semantic-value.v1 carrier schema when absent, and treats an unknown
// contract as a missing platform capability rather than a silent pass.
class ContractCatalogAdmission {
 public:
  explicit ContractCatalogAdmission(const JsonValue& contract_catalog);

  // True when `value` satisfies the named contract. Throws when the contract is
  // unknown; an unsupported schema mechanic rejects the value.
  bool admits(const std::string& contract_id, const JsonValue& value) const;

 private:
  struct ResolvedSchema {
    const JsonValue* schema = nullptr;
    const JsonValue* root = nullptr;
  };

  bool matches_schema(const JsonValue& schema, const JsonValue& value, const JsonValue& root,
                      std::set<std::string> seen) const;
  ResolvedSchema resolve_reference(const std::string& reference, const JsonValue& root,
                                   bool& resolved) const;
  void register_aliases(const JsonValue& entry, const JsonValue& schema);

  std::map<std::string, JsonValue> schemas_;
  std::map<std::string, JsonValue> documents_;
};

// The platform semantic-value.v1 carrier schema, in declared member order.
JsonValue platform_semantic_value_schema();

}  // namespace sda::graph
