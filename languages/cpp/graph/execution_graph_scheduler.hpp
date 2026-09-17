#pragma once

#include <functional>
#include <map>
#include <optional>
#include <string>
#include <vector>

#include "ordered_json.hpp"

namespace sda::graph {

// A provider's only routing envelope back to the scheduler.
struct ProviderOutcome {
  JsonValue outcomeValue;
  std::optional<std::string> outcomeVariant;
  std::optional<std::string> disposition;
};

struct BindingContext {
  const JsonValue* edge = nullptr;
  const JsonValue* sourceCell = nullptr;
  const JsonValue* targetCell = nullptr;
  std::string rootExecutionId;
  std::string sourceCellExecutionId;
};

struct ExecutionContext {
  std::string graphId;
  std::string cellId;
  std::string cellExecutionId;
  std::string rootExecutionId;
  std::string providerProfileId;
  const JsonValue* configuration = nullptr;
  std::string authorityId;
  const JsonValue* rootInput = nullptr;
  const JsonValue* decompositionInput = nullptr;
  std::string iterationId;
  std::string primitiveProfileId;
  std::string altitude;
  std::optional<int> foldIndex;
  std::function<JsonValue(const std::string&, const JsonValue&,
                          const std::function<JsonValue()>&)>
      invokePhysicalEffect;
};

using GraphProvider = std::function<ProviderOutcome(const JsonValue&, const ExecutionContext&)>;

struct SchedulerOptions {
  std::map<std::string, GraphProvider> providers;
  std::function<bool()> cancelled;
  std::function<bool(const std::string&, const JsonValue&, const std::string&, const std::string&)>
      admitContract;
  std::function<JsonValue(const std::string&, const JsonValue&, const BindingContext&)>
      projectBinding;
  std::string rootExecutionId;
  std::function<void(const JsonValue&)> effectSink;
};

std::string canonical_json(const JsonValue& value);
std::string sha256_digest(const JsonValue& value);
std::string canonical_graph_digest(const JsonValue& graph);
std::string realized_graph_digest(const JsonValue& graph, const JsonValue& overlay);

// Target-native plan-v3 token scheduler with parity to the Node semantic
// execution graph scheduler.
class SemanticExecutionGraphScheduler {
 public:
  SemanticExecutionGraphScheduler(const JsonValue& plan, SchedulerOptions options);

  JsonValue execute(const JsonValue& input);

 private:
  struct Token {
    std::string cellId;
    JsonValue input;
    std::optional<std::string> parentExecutionId;
    const JsonValue* incomingEdge = nullptr;
    std::optional<std::string> resumeExecutionId;
    std::optional<JsonValue> resumeInput;
    std::optional<std::string> iterationId;
    std::vector<std::optional<std::string>> returnIterationIds;
    std::vector<JsonValue> decompositionInputs;
    bool cancellationRouted = false;
  };

  const JsonValue* cell_lookup(const std::string& cellId) const;
  bool admit(const std::string& contractId, const JsonValue& value, const std::string& direction,
             const std::string& cellId) const;
  const JsonValue* scenarioRootInput(const std::string& cellId,
                                     const std::optional<std::string>& parentExecutionId) const;

  ProviderOutcome executeCell(const JsonValue& cell, const std::string& cellExecutionId,
                              const std::string& rootExecutionId, const Token& token);
  ProviderOutcome executeFold(const JsonValue& cell, const JsonValue& input,
                              const std::string& cellExecutionId,
                              const std::string& rootExecutionId,
                              const JsonValue* scenarioRoot);
  std::vector<const JsonValue*> selectEdges(const JsonValue& cell, const ProviderOutcome& completed,
                                            std::map<std::string, int>& recurrenceCount);
  void complete(const JsonValue& cell, const std::string& cellExecutionId, const Token& token,
                const ProviderOutcome& completed, const std::vector<const JsonValue*>& selected,
                const std::string& canonicalDigest, const std::string& realizedDigest,
                std::vector<JsonValue>& sink, int logicalOrder);

  JsonValue graph_;
  JsonValue overlay_;
  SchedulerOptions options_;
  JsonValue rootInput_;
  std::string effectiveRootExecutionId_;
  std::map<std::string, const JsonValue*> cells_;
  std::map<std::string, std::vector<const JsonValue*>> outgoing_;
  std::map<std::string, const JsonValue*> bindings_;
  std::map<std::string, const JsonValue*> groups_;
  std::map<std::string, const JsonValue*> recurrences_;
  std::map<std::string, const JsonValue*> decompositions_;
  std::map<std::string, int> recurrenceLimits_;
  std::map<std::string, JsonValue> portInputByProviderCell_;
  std::map<std::string, ProviderOutcome> providerOutcomeByParentExecution_;
  std::map<std::string, JsonValue> scenarioInputByExecutionId_;
  std::map<std::string, std::string> parentExecutionIdByExecutionId_;
  std::map<std::string, std::string> cellIdByExecutionId_;
  std::map<std::string, std::string> scenarioAncestorByCellId_;
};

}  // namespace sda::graph
