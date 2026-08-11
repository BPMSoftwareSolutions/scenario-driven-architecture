#pragma once

#include <filesystem>
#include <string>
#include <vector>

namespace sda::conformance {

struct SharedExecutionFixture {
  std::string fixture_id;
  std::string scenario_id;
  std::string input_id;
  std::string input_contract_id;
  std::string event_id;
  std::string execution_authority_id;
  std::string outcome_id;
  std::string outcome_contract_id;
  bool terminal;
  bool input_rejected;
  bool execution_throws;
  bool outcome_rejected;
  std::string expected_disposition;
  std::vector<std::string> expected_trace;
};

std::vector<SharedExecutionFixture> load_shared_execution_fixtures(
    const std::filesystem::path& corpus_directory,
    const std::filesystem::path& expectations_directory,
    const std::filesystem::path& execution_vector);

}  // namespace sda::conformance
