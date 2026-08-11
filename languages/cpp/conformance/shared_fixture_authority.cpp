#include "shared_fixture_authority.hpp"

#include "json_value.hpp"

#include <algorithm>
#include <map>
#include <stdexcept>

namespace sda::conformance {
namespace {

using sda::platform::JsonValue;
using sda::platform::read_json;

std::vector<std::filesystem::path> json_files(const std::filesystem::path& directory) {
  if (!std::filesystem::is_directory(directory)) throw std::runtime_error("JSON authority directory is missing: " + directory.string());
  std::vector<std::filesystem::path> files;
  for (const auto& entry : std::filesystem::directory_iterator(directory)) {
    if (entry.is_regular_file() && entry.path().extension() == ".json") files.push_back(entry.path());
  }
  std::sort(files.begin(), files.end());
  return files;
}

std::string action_outcome(const JsonValue& fixture, const std::string& action) {
  const auto* value = fixture.optional_member(action);
  return value ? value->member("outcome").as_string(action + ".outcome") : "";
}

}  // namespace

std::vector<SharedExecutionFixture> load_shared_execution_fixtures(
    const std::filesystem::path& corpus_directory,
    const std::filesystem::path& expectations_directory,
    const std::filesystem::path& execution_vector) {
  std::map<std::string, JsonValue> expectations;
  for (const auto& file : json_files(expectations_directory)) {
    auto document = read_json(file);
    expectations.emplace(document.member("fixtureId").as_string("fixtureId"), std::move(document));
  }

  std::vector<std::string> canonical_steps;
  const auto vector_document = read_json(execution_vector);
  for (const auto& step : vector_document.member("steps").as_array("steps")) {
    canonical_steps.push_back(step.member("stepId").as_string("stepId"));
  }
  if (canonical_steps.empty()) throw std::runtime_error("canonical execution vector has no steps");

  std::vector<SharedExecutionFixture> fixtures;
  for (const auto& file : json_files(corpus_directory)) {
    const auto fixture = read_json(file);
    const auto fixture_id = fixture.member("fixtureId").as_string("fixtureId");
    const auto expectation_found = expectations.find(fixture_id);
    if (expectation_found == expectations.end()) throw std::runtime_error("fixture has no expectation: " + fixture_id);
    const auto& expectation = expectation_found->second;
    if (fixture.member("expectationId").as_string("expectationId") != expectation.member("expectationId").as_string("expectationId")) {
      throw std::runtime_error("fixture expectation identity mismatch: " + fixture_id);
    }

    const auto& scenario = fixture.member("scenario");
    const auto& input = scenario.member("input");
    const auto& event = scenario.member("event");
    const auto& outcome = scenario.member("outcome");
    const bool input_rejected = action_outcome(fixture, "admitInput") == "reject";
    const bool execution_throws = action_outcome(fixture, "executeEventAuthority") == "throw";
    const bool outcome_rejected = action_outcome(fixture, "admitOutcome") == "reject";
    const std::size_t trace_size = input_rejected ? 1 : execution_throws ? 3 : outcome_rejected ? 4 : canonical_steps.size();
    if (trace_size > canonical_steps.size()) throw std::runtime_error("fixture trace exceeds canonical execution vector");

    fixtures.push_back(SharedExecutionFixture{
        .fixture_id = fixture_id,
        .scenario_id = scenario.member("scenarioId").as_string("scenario.scenarioId"),
        .input_id = input.member("inputId").as_string("scenario.input.inputId"),
        .input_contract_id = input.member("contract").member("contractId").as_string("scenario.input.contract.contractId"),
        .event_id = event.member("eventId").as_string("scenario.event.eventId"),
        .execution_authority_id = event.member("executionAuthorityId").as_string("scenario.event.executionAuthorityId"),
        .outcome_id = outcome.member("outcomeId").as_string("scenario.outcome.outcomeId"),
        .outcome_contract_id = outcome.member("contract").member("contractId").as_string("scenario.outcome.contract.contractId"),
        .terminal = outcome.member("terminal").as_boolean("scenario.outcome.terminal"),
        .input_rejected = input_rejected,
        .execution_throws = execution_throws,
        .outcome_rejected = outcome_rejected,
        .expected_disposition = expectation.member("expected").member("disposition").as_string("expectation.expected.disposition"),
        .expected_trace = std::vector<std::string>(canonical_steps.begin(), canonical_steps.begin() + static_cast<std::ptrdiff_t>(trace_size))});
  }
  if (fixtures.empty()) throw std::runtime_error("shared execution corpus is empty");
  return fixtures;
}

}  // namespace sda::conformance
