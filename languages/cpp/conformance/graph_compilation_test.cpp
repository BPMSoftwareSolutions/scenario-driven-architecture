#include <cstddef>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>

#include "graph/execution_graph_compiler.hpp"
#include "graph/graph_normalizer.hpp"
#include "graph/ordered_json.hpp"

namespace {

using sda::graph::canonical_graph_digest;
using sda::graph::ExecutionGraphCompilation;
using sda::graph::JsonValue;
using sda::graph::parse_ordered_json;
using sda::graph::SemanticExecutionGraphCompiler;

const char* kExpectedDigest =
    "sha256:9d2604b78e6ef1f15d6aafa3ebdb184a3e66daa9c2868786d31924e30f4abdc5";
const char* kExpectedClassificationDigest =
    "sha256:cf65fdf61a6bd84ec40722faa8e1117f41a84d033dbcdb5405d2fbd50accdd41";

const JsonValue* member(const JsonValue& value, std::string_view key) {
  if (!value.is_object()) return nullptr;
  return value.as_object().find(key);
}

std::string text_of(const JsonValue& value, std::string_view key,
                    const std::string& fallback = std::string()) {
  const JsonValue* found = member(value, key);
  return (found != nullptr && found->is_string()) ? found->as_string() : fallback;
}

std::size_t number_size(const JsonValue& value, std::string_view key) {
  const JsonValue* found = member(value, key);
  return (found != nullptr && found->is_number()) ? static_cast<std::size_t>(found->as_number())
                                                  : 0;
}

JsonValue read_json_file(const std::filesystem::path& path) {
  std::ifstream stream(path, std::ios::binary);
  if (!stream) throw std::runtime_error("cannot read fixture: " + path.string());
  std::ostringstream buffer;
  buffer << stream.rdbuf();
  return parse_ordered_json(buffer.str());
}

std::size_t array_size(const JsonValue& value, std::string_view key) {
  const JsonValue* found = member(value, key);
  return (found != nullptr && found->is_array()) ? found->as_array().size() : 0;
}

JsonValue load_fixture_sources(const std::filesystem::path& root, const std::string& relative) {
  const JsonValue document = read_json_file(root / relative);
  const JsonValue* sources = member(document, "sources");
  if (sources == nullptr) throw std::runtime_error("fixture is missing 'sources'");
  return *sources;
}

const JsonValue* find_cell(const JsonValue& graph, const std::string& cell_id) {
  const JsonValue* cells = member(graph, "cells");
  if (cells == nullptr || !cells->is_array()) return nullptr;
  for (const JsonValue& cell : cells->as_array()) {
    const JsonValue* found = member(cell, "cellId");
    if (found != nullptr && found->is_string() && found->as_string() == cell_id) return &cell;
  }
  return nullptr;
}

std::map<std::string, std::string> variant_classifications(const JsonValue& cell) {
  std::map<std::string, std::string> result;
  const JsonValue* outcome = member(cell, "outcome");
  if (outcome == nullptr) return result;
  const JsonValue* classifications = member(*outcome, "variantClassifications");
  if (classifications == nullptr) return result;
  if (!classifications->is_object()) {
    throw std::runtime_error("variantClassifications is not an object");
  }
  for (const auto& entry : classifications->as_object().entries()) {
    if (!entry.second.is_string()) {
      throw std::runtime_error("variantClassification is not a string");
    }
    result[entry.first] = entry.second.as_string();
  }
  return result;
}

std::size_t classified_cell_count(const JsonValue& graph) {
  const JsonValue* cells = member(graph, "cells");
  if (cells == nullptr || !cells->is_array()) return 0;
  std::size_t count = 0;
  for (const JsonValue& cell : cells->as_array()) {
    const JsonValue* outcome = member(cell, "outcome");
    if (outcome != nullptr && member(*outcome, "variantClassifications") != nullptr) ++count;
  }
  return count;
}

struct Expectation {
  std::string digest;
  std::size_t cells;
  std::size_t edges;
};

bool check_graph(const std::string& name, const JsonValue& graph, const Expectation& expected) {
  const std::string digest = canonical_graph_digest(graph);
  const std::size_t cell_count = array_size(graph, "cells");
  const std::size_t edge_count = array_size(graph, "edges");

  std::cout << name << "\n";
  std::cout << "  digest: " << digest << "\n";
  std::cout << "  cells:  " << cell_count << "\n";
  std::cout << "  edges:  " << edge_count << "\n";

  bool ok = true;
  if (digest != expected.digest) {
    std::cerr << "FAIL: canonicalGraphDigest " << digest << " != " << expected.digest << "\n";
    ok = false;
  }
  if (cell_count != expected.cells) {
    std::cerr << "FAIL: expected " << expected.cells << " cells, observed " << cell_count << "\n";
    ok = false;
  }
  if (edge_count != expected.edges) {
    std::cerr << "FAIL: expected " << expected.edges << " edges, observed " << edge_count << "\n";
    ok = false;
  }
  return ok;
}

bool check_classified_cell(const JsonValue& graph, const std::string& cell_id,
                           const std::map<std::string, std::string>& expected) {
  const JsonValue* cell = find_cell(graph, cell_id);
  if (cell == nullptr) {
    std::cerr << "FAIL: missing cell " << cell_id << "\n";
    return false;
  }
  const std::map<std::string, std::string> observed = variant_classifications(*cell);
  if (observed != expected) {
    std::cerr << "FAIL: " << cell_id << " variantClassifications mismatch\n";
    return false;
  }
  return true;
}

}  // namespace

int main(int argc, char* argv[]) {
  try {
    std::filesystem::path root;
    if (argc >= 2) {
      root = argv[1];
    } else {
      const std::filesystem::path relative =
          "conformance/execution-graph/fixtures/graph-compilation.sources.json";
      std::filesystem::path candidate = std::filesystem::current_path();
      while (!std::filesystem::exists(candidate / relative) && candidate.has_parent_path() &&
             candidate.parent_path() != candidate) {
        candidate = candidate.parent_path();
      }
      root = candidate;
    }

    const JsonValue sources = load_fixture_sources(
        root, "conformance/execution-graph/fixtures/graph-compilation.sources.json");
    const ExecutionGraphCompilation compilation =
        SemanticExecutionGraphCompiler().compile(sources);

    const JsonValue classification_sources = load_fixture_sources(
        root,
        "conformance/execution-graph/fixtures/graph-compilation-classification.sources.json");
    const ExecutionGraphCompilation classification_compilation =
        SemanticExecutionGraphCompiler().compile(classification_sources);

    std::cout << "CPP GRAPH COMPILATION\n";
    bool ok = check_graph("  graph-compilation", compilation.graph,
                          Expectation{kExpectedDigest, 15, 16});
    if (classified_cell_count(compilation.graph) != 0) {
      std::cerr << "FAIL: string-only fixture produced variantClassifications\n";
      ok = false;
    }
    ok = check_graph("  graph-compilation-classification", classification_compilation.graph,
                     Expectation{kExpectedClassificationDigest, 15, 16}) &&
         ok;
    if (classified_cell_count(classification_compilation.graph) != 2) {
      std::cerr << "FAIL: expected 2 classified cells, observed "
                << classified_cell_count(classification_compilation.graph) << "\n";
      ok = false;
    }
    if (!check_classified_cell(classification_compilation.graph, "cell:scenario:root",
                               {{"SUCCESS", "success"}, {"FAILURE", "failure"}})) {
      ok = false;
    }
    if (!check_classified_cell(
            classification_compilation.graph, "cell:mechanic:root.fold",
            {{"SUCCESS", "success"}, {"FAILURE", "failure"}, {"CANCELLED", "failure"}})) {
      ok = false;
    }
    if (!check_classified_cell(classification_compilation.graph, "cell:mechanic:root.invoke", {})) {
      ok = false;
    }

    const JsonValue effect_document = read_json_file(
        root / "conformance/execution-graph/fixtures/graph-compilation-effect-descent.sources.json");
    const JsonValue* effect_sources = member(effect_document, "sources");
    if (effect_sources == nullptr) throw std::runtime_error("fixture is missing 'sources'");
    const ExecutionGraphCompilation effect_compilation =
        SemanticExecutionGraphCompiler().compile(*effect_sources);
    ok = check_graph(
             "  graph-compilation-effect-descent", effect_compilation.graph,
             Expectation{text_of(effect_document, "expectedGraphDigest"),
                         number_size(effect_document, "expectedCellCount"),
                         number_size(effect_document, "expectedEdgeCount")}) &&
         ok;
    const JsonValue* physical_cell = find_cell(effect_compilation.graph, "cell:physical:exchange");
    bool marks_observational = false;
    bool descends_from_provider = false;
    if (physical_cell != nullptr) {
      const JsonValue* execution = member(*physical_cell, "execution");
      if (execution != nullptr) {
        const JsonValue* marker = member(*execution, "observational");
        marks_observational = marker != nullptr && marker->is_boolean() && marker->as_boolean();
      }
      descends_from_provider = text_of(*physical_cell, "parentCellId") == "cell:provider:exchange";
    }
    if (!marks_observational || !descends_from_provider) {
      std::cerr << "FAIL: effect descent physical cell is not an observational provider child\n";
      ok = false;
    }

    if (!ok) {
      std::cout << "CPP GRAPH COMPILATION: FAIL\n";
      return 1;
    }
    std::cout << "CPP GRAPH COMPILATION: PASS\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << "CPP GRAPH COMPILATION: fatal: " << error.what() << "\n";
    return 1;
  }
}
