#include <cstddef>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>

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

const JsonValue* member(const JsonValue& value, std::string_view key) {
  if (!value.is_object()) return nullptr;
  return value.as_object().find(key);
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
    const std::filesystem::path fixture =
        root / "conformance/execution-graph/fixtures/graph-compilation.sources.json";
    const JsonValue document = read_json_file(fixture);
    const JsonValue* sources = member(document, "sources");
    if (sources == nullptr) throw std::runtime_error("fixture is missing 'sources'");

    const ExecutionGraphCompilation compilation =
        SemanticExecutionGraphCompiler().compile(*sources);
    const std::string digest = canonical_graph_digest(compilation.graph);
    const std::size_t cell_count = array_size(compilation.graph, "cells");
    const std::size_t edge_count = array_size(compilation.graph, "edges");

    std::cout << "CPP GRAPH COMPILATION\n";
    std::cout << "  digest: " << digest << "\n";
    std::cout << "  cells:  " << cell_count << "\n";
    std::cout << "  edges:  " << edge_count << "\n";

    bool ok = true;
    if (digest != kExpectedDigest) {
      std::cerr << "FAIL: canonicalGraphDigest " << digest << " != " << kExpectedDigest << "\n";
      ok = false;
    }
    if (cell_count != 15) {
      std::cerr << "FAIL: expected 15 cells, observed " << cell_count << "\n";
      ok = false;
    }
    if (edge_count != 16) {
      std::cerr << "FAIL: expected 16 edges, observed " << edge_count << "\n";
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
