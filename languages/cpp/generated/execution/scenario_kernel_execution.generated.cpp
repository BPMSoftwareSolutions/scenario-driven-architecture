// Code generated from languages/cpp/projection/provider-authority.json; DO NOT EDIT.
#include "scenario_kernel_execution.generated.hpp"

#include <optional>
#include <utility>

namespace sda::execution {
namespace {

generated::ScenarioExecution execution(
    const generated::Scenario& scenario,
    const ExecuteOptions& options,
    std::any input,
    std::optional<std::any> outcome,
    generated::Disposition disposition) {
  return generated::ScenarioExecution{
      .execution_id = options.execution_id,
      .scenario_id = scenario.scenario_id,
      .root_execution_id = options.root_execution_id,
      .input = std::move(input),
      .event = scenario.event,
      .parent_execution_id = options.parent_execution_id,
      .outcome = std::move(outcome),
      .disposition = disposition};
}

}  // namespace

generated::Disposition CanonicalDispositionResolver::resolve(
    const generated::Scenario& scenario,
    const std::any&) {
  return scenario.outcome.terminal
      ? generated::Disposition::terminated
      : generated::Disposition::completed;
}

generated::ScenarioExecution ScenarioKernel::execute(
    const generated::Scenario& scenario,
    const ExecuteOptions& options) {
  const auto observe = [&](std::string step_id, std::int64_t sequence, std::string status) {
    observer_.observe(ExecutionStepObservation{
        .observation_type = "scenario-execution-observation.v1",
        .execution_id = options.execution_id,
        .root_execution_id = options.root_execution_id,
        .parent_execution_id = options.parent_execution_id,
        .scenario_id = scenario.scenario_id,
        .step_id = std::move(step_id),
        .sequence = sequence,
        .status = std::move(status),
        .observed_at = clock_.now()});
  };

  std::any admitted_input;
  try {
    admitted_input = contracts_.admit(scenario.input.contract, options.input);
    observe("admit-input", 0, "observed");
  } catch (const CancellationError&) {
    throw;
  } catch (const ContractAdmissionError&) {
    observe("admit-input", 0, "admission-rejected");
    return execution(scenario, options, options.input, std::nullopt, generated::Disposition::rejected);
  }

  const auto authority = authority_resolver_.resolve(scenario.event);
  observe("resolve-event-authority", 1, "observed");

  std::any candidate_outcome;
  try {
    candidate_outcome = executor_.execute(authority, admitted_input);
    observe("execute-event-authority", 2, "observed");
  } catch (const CancellationError&) {
    throw;
  } catch (...) {
    observe("execute-event-authority", 2, "execution-failed");
    return execution(scenario, options, admitted_input, std::nullopt, generated::Disposition::failed);
  }

  std::any admitted_outcome;
  try {
    admitted_outcome = contracts_.admit(scenario.outcome.contract, candidate_outcome);
    observe("admit-outcome", 3, "observed");
  } catch (const CancellationError&) {
    throw;
  } catch (const ContractAdmissionError&) {
    observe("admit-outcome", 3, "admission-rejected");
    return execution(scenario, options, admitted_input, candidate_outcome, generated::Disposition::rejected);
  }

  const auto disposition = dispositions_.resolve(scenario, admitted_outcome);
  observe("resolve-disposition", 4, "observed");
  return execution(scenario, options, admitted_input, admitted_outcome, disposition);
}

}  // namespace sda::execution
