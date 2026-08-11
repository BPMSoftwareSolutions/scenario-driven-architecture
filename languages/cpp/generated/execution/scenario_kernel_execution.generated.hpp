// Code generated from languages/cpp/projection/provider-authority.json; DO NOT EDIT.
#pragma once

#include "sda/scenario_kernel.generated.hpp"

#include <any>
#include <optional>
#include <stdexcept>
#include <string>
#include <utility>

namespace sda::execution {

class ContractAdmissionError : public std::runtime_error {
 public:
  using std::runtime_error::runtime_error;
};

class CancellationError : public std::runtime_error {
 public:
  using std::runtime_error::runtime_error;
};

struct ExecutionAuthority {
  std::string execution_authority_id;
};

struct ExecuteOptions {
  std::string execution_id;
  std::string root_execution_id;
  std::any input;
  std::optional<std::string> parent_execution_id = std::nullopt;
};

struct ExecutionStepObservation {
  std::string observation_type = "scenario-execution-observation.v1";
  std::string execution_id;
  std::string root_execution_id;
  std::optional<std::string> parent_execution_id;
  std::string scenario_id;
  std::string step_id;
  std::int64_t sequence;
  std::string status;
  std::string observed_at;
};

class ContractValidator {
 public:
  virtual ~ContractValidator() = default;
  virtual std::any admit(const generated::ContractReference& contract, const std::any& value) = 0;
};

class ExecutionAuthorityResolver {
 public:
  virtual ~ExecutionAuthorityResolver() = default;
  virtual ExecutionAuthority resolve(const generated::ScenarioEvent& event) = 0;
};

class SemanticExecutor {
 public:
  virtual ~SemanticExecutor() = default;
  virtual std::any execute(const ExecutionAuthority& authority, const std::any& admitted_input) = 0;
};

class DispositionResolver {
 public:
  virtual ~DispositionResolver() = default;
  virtual generated::Disposition resolve(const generated::Scenario& scenario, const std::any& admitted_outcome) = 0;
};

class ExecutionObserver {
 public:
  virtual ~ExecutionObserver() = default;
  virtual void observe(ExecutionStepObservation observation) = 0;
};

class ExecutionClock {
 public:
  virtual ~ExecutionClock() = default;
  virtual std::string now() = 0;
};

class CanonicalDispositionResolver final : public DispositionResolver {
 public:
  generated::Disposition resolve(const generated::Scenario& scenario, const std::any& admitted_outcome) override;
};

class ScenarioKernel final {
 public:
  ScenarioKernel(
      ContractValidator& contracts,
      ExecutionAuthorityResolver& authority_resolver,
      SemanticExecutor& executor,
      DispositionResolver& dispositions,
      ExecutionObserver& observer,
      ExecutionClock& clock)
      : contracts_(contracts),
        authority_resolver_(authority_resolver),
        executor_(executor),
        dispositions_(dispositions),
        observer_(observer),
        clock_(clock) {}

  generated::ScenarioExecution execute(const generated::Scenario& scenario, const ExecuteOptions& options);

 private:
  ContractValidator& contracts_;
  ExecutionAuthorityResolver& authority_resolver_;
  SemanticExecutor& executor_;
  DispositionResolver& dispositions_;
  ExecutionObserver& observer_;
  ExecutionClock& clock_;
};

}  // namespace sda::execution
