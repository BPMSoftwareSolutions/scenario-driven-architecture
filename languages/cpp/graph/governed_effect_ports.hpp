#pragma once

#include <chrono>
#include <functional>
#include <map>
#include <string>

#include "execution_graph_scheduler.hpp"
#include "ordered_json.hpp"

namespace sda::graph {

struct CredentialBinding {
  std::string credential;
  std::string invocation_identity;
  std::string requesting_capability_id;
  std::string endpoint_authority_digest;
  std::string effect_scope;
  std::string credential_injection_rule_id;
  std::string header_name;
  long long expires_at_milliseconds = 0;
};

class GovernedEffectContext {
 public:
  GovernedEffectContext();

  std::map<std::string, CredentialBinding> credential_bindings;
  std::function<std::string(const std::string&)> credential_reader;
  std::function<std::string()> random_id;
  std::function<std::chrono::system_clock::time_point()> now;
  bool allow_loopback_http_for_conformance = false;
};

JsonObject bind_external_credential_reference(const JsonObject& configuration,
                                              const JsonValue& input,
                                              const ExecutionContext& context,
                                              GovernedEffectContext& effect_context);

JsonObject observe_governed_http_exchange(const JsonObject& configuration,
                                          const JsonValue& input,
                                          const ExecutionContext& context,
                                          GovernedEffectContext& effect_context);

}  // namespace sda::graph
