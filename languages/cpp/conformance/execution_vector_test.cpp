#include "scenario_kernel_execution.generated.hpp"

#include <any>
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace {

using sda::execution::CanonicalDispositionResolver;
using sda::execution::ContractAdmissionError;
using sda::execution::ContractValidator;
using sda::execution::ExecuteOptions;
using sda::execution::ExecutionAuthority;
using sda::execution::ExecutionAuthorityResolver;
using sda::execution::ExecutionClock;
using sda::execution::ExecutionObserver;
using sda::execution::ExecutionStepObservation;
using sda::execution::ScenarioKernel;
using sda::execution::SemanticExecutor;
using sda::generated::ContractReference;
using sda::generated::Disposition;
using sda::generated::Scenario;
using sda::generated::ScenarioEvent;
using sda::generated::ScenarioInput;
using sda::generated::ScenarioOutcome;

void require(bool condition, const std::string& message) {
  if (!condition) throw std::runtime_error(message);
}

Scenario scenario(bool terminal = false) {
  return Scenario{
      .scenario_id = "scenario.cpp.conformance",
      .input = ScenarioInput{
          .input_id = "input.cpp.conformance",
          .contract = ContractReference{.contract_id = "contract.input.v1"}},
      .event = ScenarioEvent{
          .event_id = "event.cpp.conformance",
          .execution_authority_id = "authority.cpp.conformance"},
      .outcome = ScenarioOutcome{
          .outcome_id = "outcome.cpp.conformance",
          .contract = ContractReference{.contract_id = "contract.outcome.v1"},
          .terminal = terminal}};
}

class FixtureValidator final : public ContractValidator {
 public:
  explicit FixtureValidator(int reject_call = 0) : reject_call_(reject_call) {}

  std::any admit(const ContractReference&, const std::any& value) override {
    calls_ += 1;
    if (calls_ == reject_call_) throw ContractAdmissionError("fixture admission rejection");
    return value;
  }

 private:
  int reject_call_;
  int calls_ = 0;
};

class FixtureAuthorityResolver final : public ExecutionAuthorityResolver {
 public:
  ExecutionAuthority resolve(const ScenarioEvent& event) override {
    return ExecutionAuthority{.execution_authority_id = event.execution_authority_id};
  }
};

class FixtureExecutor final : public SemanticExecutor {
 public:
  explicit FixtureExecutor(bool fail = false) : fail_(fail) {}

  std::any execute(const ExecutionAuthority&, const std::any&) override {
    if (fail_) throw std::runtime_error("fixture execution failure");
    return std::string("candidate-outcome");
  }

 private:
  bool fail_;
};

class FixtureObserver final : public ExecutionObserver {
 public:
  void observe(ExecutionStepObservation observation) override {
    observations.push_back(std::move(observation));
  }

  std::vector<ExecutionStepObservation> observations;
};

class FixtureClock final : public ExecutionClock {
 public:
  std::string now() override {
    return "2026-08-11T00:00:00Z";
  }
};

void require_trace(const FixtureObserver& observer, const std::vector<std::string>& expected) {
  require(observer.observations.size() == expected.size(), "unexpected observation count");
  for (std::size_t index = 0; index < expected.size(); index += 1) {
    require(observer.observations[index].step_id == expected[index], "unexpected execution step order");
    require(observer.observations[index].sequence == static_cast<std::int64_t>(index), "unexpected execution sequence");
  }
}

void happy_path() {
  FixtureValidator validator;
  FixtureAuthorityResolver authority;
  FixtureExecutor executor;
  CanonicalDispositionResolver dispositions;
  FixtureObserver observer;
  FixtureClock clock;
  ScenarioKernel kernel(validator, authority, executor, dispositions, observer, clock);
  const auto result = kernel.execute(scenario(), ExecuteOptions{
      .execution_id = "execution.happy",
      .root_execution_id = "execution.happy",
      .input = std::string("admitted-input")});
  require(result.disposition == Disposition::completed, "happy path must complete");
  require_trace(observer, {"admit-input", "resolve-event-authority", "execute-event-authority", "admit-outcome", "resolve-disposition"});
}

void input_admission_failure() {
  FixtureValidator validator(1);
  FixtureAuthorityResolver authority;
  FixtureExecutor executor;
  CanonicalDispositionResolver dispositions;
  FixtureObserver observer;
  FixtureClock clock;
  ScenarioKernel kernel(validator, authority, executor, dispositions, observer, clock);
  const auto result = kernel.execute(scenario(), ExecuteOptions{
      .execution_id = "execution.input-rejected",
      .root_execution_id = "execution.input-rejected",
      .input = std::string("invalid-input")});
  require(result.disposition == Disposition::rejected, "input admission failure must reject");
  require_trace(observer, {"admit-input"});
  require(observer.observations.back().status == "admission-rejected", "input rejection status drifted");
}

void execution_failure() {
  FixtureValidator validator;
  FixtureAuthorityResolver authority;
  FixtureExecutor executor(true);
  CanonicalDispositionResolver dispositions;
  FixtureObserver observer;
  FixtureClock clock;
  ScenarioKernel kernel(validator, authority, executor, dispositions, observer, clock);
  const auto result = kernel.execute(scenario(), ExecuteOptions{
      .execution_id = "execution.failed",
      .root_execution_id = "execution.failed",
      .input = std::string("admitted-input")});
  require(result.disposition == Disposition::failed, "execution failure must fail");
  require_trace(observer, {"admit-input", "resolve-event-authority", "execute-event-authority"});
  require(observer.observations.back().status == "execution-failed", "execution failure status drifted");
}

void outcome_admission_failure() {
  FixtureValidator validator(2);
  FixtureAuthorityResolver authority;
  FixtureExecutor executor;
  CanonicalDispositionResolver dispositions;
  FixtureObserver observer;
  FixtureClock clock;
  ScenarioKernel kernel(validator, authority, executor, dispositions, observer, clock);
  const auto result = kernel.execute(scenario(), ExecuteOptions{
      .execution_id = "execution.outcome-rejected",
      .root_execution_id = "execution.outcome-rejected",
      .input = std::string("admitted-input")});
  require(result.disposition == Disposition::rejected, "outcome admission failure must reject");
  require_trace(observer, {"admit-input", "resolve-event-authority", "execute-event-authority", "admit-outcome"});
  require(observer.observations.back().status == "admission-rejected", "outcome rejection status drifted");
}

void terminal_outcome() {
  FixtureValidator validator;
  FixtureAuthorityResolver authority;
  FixtureExecutor executor;
  CanonicalDispositionResolver dispositions;
  FixtureObserver observer;
  FixtureClock clock;
  ScenarioKernel kernel(validator, authority, executor, dispositions, observer, clock);
  const auto result = kernel.execute(scenario(true), ExecuteOptions{
      .execution_id = "execution.terminal",
      .root_execution_id = "execution.terminal",
      .input = std::string("admitted-input")});
  require(result.disposition == Disposition::terminated, "terminal outcome must terminate");
  require_trace(observer, {"admit-input", "resolve-event-authority", "execute-event-authority", "admit-outcome", "resolve-disposition"});
}

}  // namespace

int main() {
  try {
    happy_path();
    input_admission_failure();
    execution_failure();
    outcome_admission_failure();
    terminal_outcome();
    std::cout << "CPP EXECUTION CONFORMANCE: tests 5, pass 5, fail 0\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << "CPP EXECUTION CONFORMANCE: tests 5, pass 0, fail 1: " << error.what() << '\n';
    return 1;
  }
}
