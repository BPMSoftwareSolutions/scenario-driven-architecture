#include "scenario_kernel_execution.generated.hpp"
#include "shared_fixture_authority.hpp"

#include <any>
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace {

using sda::conformance::SharedExecutionFixture;
using sda::conformance::load_shared_execution_fixtures;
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

void require_native_runtime_boundary() {
#if !defined(__clang__) || !defined(__apple_build_version__)
  throw std::runtime_error("native boundary requires Apple Clang");
#endif
#if !defined(__APPLE__)
  throw std::runtime_error("native boundary requires macOS");
#endif
#if !defined(__arm64__) && !defined(__aarch64__)
  throw std::runtime_error("native boundary requires arm64");
#endif
}

Scenario scenario(const SharedExecutionFixture& fixture) {
  return Scenario{
      .scenario_id = fixture.scenario_id,
      .input = ScenarioInput{
          .input_id = fixture.input_id,
          .contract = ContractReference{.contract_id = fixture.input_contract_id}},
      .event = ScenarioEvent{
          .event_id = fixture.event_id,
          .execution_authority_id = fixture.execution_authority_id},
      .outcome = ScenarioOutcome{
          .outcome_id = fixture.outcome_id,
          .contract = ContractReference{.contract_id = fixture.outcome_contract_id},
          .terminal = fixture.terminal}};
}

class FixtureValidator final : public ContractValidator {
 public:
  explicit FixtureValidator(const SharedExecutionFixture& fixture) : fixture_(fixture) {}

  std::any admit(const ContractReference&, const std::any& value) override {
    calls_ += 1;
    if ((calls_ == 1 && fixture_.input_rejected) || (calls_ == 2 && fixture_.outcome_rejected)) {
      throw ContractAdmissionError("fixture admission rejection");
    }
    return value;
  }

 private:
  const SharedExecutionFixture& fixture_;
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
  explicit FixtureExecutor(bool fail) : fail_(fail) {}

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

std::string disposition_name(Disposition disposition) {
  switch (disposition) {
    case Disposition::completed: return "completed";
    case Disposition::terminated: return "terminated";
    case Disposition::rejected: return "rejected";
    case Disposition::failed: return "failed";
  }
  throw std::runtime_error("unknown disposition");
}

void require_trace(const SharedExecutionFixture& fixture, const FixtureObserver& observer) {
  require(observer.observations.size() == fixture.expected_trace.size(), fixture.fixture_id + ": unexpected observation count");
  for (std::size_t index = 0; index < fixture.expected_trace.size(); index += 1) {
    require(observer.observations[index].step_id == fixture.expected_trace[index], fixture.fixture_id + ": unexpected execution step order");
    require(observer.observations[index].sequence == static_cast<std::int64_t>(index), fixture.fixture_id + ": unexpected execution sequence");
  }
}

void run_fixture(const SharedExecutionFixture& fixture) {
  FixtureValidator validator(fixture);
  FixtureAuthorityResolver authority;
  FixtureExecutor executor(fixture.execution_throws);
  CanonicalDispositionResolver dispositions;
  FixtureObserver observer;
  FixtureClock clock;
  ScenarioKernel kernel(validator, authority, executor, dispositions, observer, clock);
  const auto execution_id = fixture.fixture_id + ".cpp-execution";
  const auto result = kernel.execute(scenario(fixture), ExecuteOptions{
      .execution_id = execution_id,
      .root_execution_id = execution_id,
      .input = std::string("shared-corpus-input")});

  require(result.disposition.has_value(), fixture.fixture_id + ": execution has no disposition");
  require(disposition_name(*result.disposition) == fixture.expected_disposition, fixture.fixture_id + ": unexpected disposition");
  require_trace(fixture, observer);
  if (fixture.input_rejected || fixture.outcome_rejected) {
    require(observer.observations.back().status == "admission-rejected", fixture.fixture_id + ": admission rejection status drifted");
  } else if (fixture.execution_throws) {
    require(observer.observations.back().status == "execution-failed", fixture.fixture_id + ": execution failure status drifted");
  }
}

}  // namespace

int main(int argc, char* argv[]) {
  std::vector<SharedExecutionFixture> fixtures;
  try {
    require(argc == 4, "expected corpus, expectations, and execution-vector paths");
    require_native_runtime_boundary();
    fixtures = load_shared_execution_fixtures(argv[1], argv[2], argv[3]);
    for (const auto& fixture : fixtures) run_fixture(fixture);
    std::cout << "CPP NATIVE RUNTIME: compiler Apple Clang, target macOS-arm64, binary Mach-O, foreign-runtime NONE, semantic-delegation NONE\n";
    std::cout << "CPP EXECUTION CONFORMANCE: tests " << fixtures.size()
              << ", pass " << fixtures.size() << ", fail 0\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << "CPP EXECUTION CONFORMANCE: tests " << fixtures.size()
              << ", pass 0, fail 1: " << error.what() << '\n';
    return 1;
  }
}
