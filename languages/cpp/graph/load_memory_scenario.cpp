#include "load_memory_scenario.hpp"

#include <sys/wait.h>
#include <unistd.h>

#include <array>
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

#include "platform/sha256.hpp"

namespace sda::graph {
namespace {

using sda::platform::sha256_hex;

constexpr const char* kOrigin = "sidefx-memory://body/";

[[noreturn]] void refuse(const std::string& code) { throw MemoryScenarioError(code); }

std::string digest(const std::string& content) { return "sha256:" + sha256_hex(content); }

std::string trim(const std::string& value) {
  std::size_t begin = 0;
  std::size_t end = value.size();
  while (begin < end && std::isspace(static_cast<unsigned char>(value[begin])) != 0) begin += 1;
  while (end > begin && std::isspace(static_cast<unsigned char>(value[end - 1])) != 0) end -= 1;
  return value.substr(begin, end - begin);
}

bool ends_with(const std::string& value, const std::string& suffix) {
  return value.size() >= suffix.size() &&
         value.compare(value.size() - suffix.size(), suffix.size(), suffix) == 0;
}

bool contains(const std::string& value, const std::string& needle) {
  return value.find(needle) != std::string::npos;
}

std::vector<std::string> split_slashes(const std::string& text) {
  std::vector<std::string> segments;
  std::string current;
  for (const char character : text) {
    if (character == '/') {
      if (!current.empty()) segments.push_back(current);
      current.clear();
    } else {
      current.push_back(character);
    }
  }
  if (!current.empty()) segments.push_back(current);
  return segments;
}

std::string body_suffix(const std::string& relative_path) {
  const std::string marker = "/body/";
  const std::size_t index = relative_path.find(marker);
  if (index == std::string::npos) return relative_path;
  return relative_path.substr(index + marker.size());
}

bool is_module_source(const std::string& relative_path) {
  static const std::array<const char*, 6> kExtensions = {".hpp", ".hh", ".h",
                                                         ".cpp", ".cc", ".cxx"};
  for (const char* extension : kExtensions) {
    if (ends_with(relative_path, extension)) return true;
  }
  return false;
}

bool is_translation_unit(const std::string& relative_path) {
  static const std::array<const char*, 3> kExtensions = {".cpp", ".cc", ".cxx"};
  for (const char* extension : kExtensions) {
    if (ends_with(relative_path, extension)) return true;
  }
  return false;
}

std::string resource_id(const std::string& relative_path) {
  if (!relative_path.empty() && relative_path.front() == '/') {
    refuse("MEMORY_RESOURCE_PATH_INVALID");
  }
  if (contains(relative_path, "?") || contains(relative_path, "#")) {
    refuse("MEMORY_RESOURCE_PATH_INVALID");
  }
  for (const std::string& segment : split_slashes(relative_path)) {
    if (segment == "..") refuse("MEMORY_RESOURCE_PATH_INVALID");
  }
  return std::string(kOrigin) + relative_path;
}

std::string shell_quote(const std::string& value) {
  std::string result = "'";
  for (const char character : value) {
    if (character == '\'') {
      result += "'\\''";
    } else {
      result.push_back(character);
    }
  }
  result.push_back('\'');
  return result;
}

int run_shell(const std::string& command, std::string& output) {
  FILE* pipe = popen(command.c_str(), "r");
  if (pipe == nullptr) refuse("MEMORY_PROCESS_FAILED");
  std::array<char, 4096> buffer{};
  std::size_t count = 0;
  while ((count = std::fread(buffer.data(), 1, buffer.size(), pipe)) > 0) {
    output.append(buffer.data(), count);
  }
  return pclose(pipe);
}

bool status_ok(int status) {
  return status != -1 && WIFEXITED(status) && WEXITSTATUS(status) == 0;
}

std::string read_file(const std::string& path) {
  std::ifstream stream(path, std::ios::binary);
  if (!stream) return std::string();
  std::ostringstream buffer;
  buffer << stream.rdbuf();
  return buffer.str();
}

void write_file(const std::string& path, const std::string& content) {
  std::ofstream stream(path, std::ios::binary | std::ios::trunc);
  if (!stream) refuse("MEMORY_TEMPORARY_FILE_FAILED");
  stream.write(content.data(), static_cast<std::streamsize>(content.size()));
  if (!stream) refuse("MEMORY_TEMPORARY_FILE_FAILED");
}

std::string make_temp_directory() {
  const std::filesystem::path directory = std::filesystem::temp_directory_path();
  std::string pattern = (directory / "sda-memory-scenario-XXXXXX").string();
  std::vector<char> buffer(pattern.begin(), pattern.end());
  buffer.push_back('\0');
  if (mkdtemp(buffer.data()) == nullptr) refuse("MEMORY_TEMPORARY_DIRECTORY_FAILED");
  return std::string(buffer.data());
}

std::string make_temp_path(const std::string& prefix) {
  const std::filesystem::path directory = std::filesystem::temp_directory_path();
  std::string pattern = (directory / (prefix + "XXXXXX")).string();
  std::vector<char> buffer(pattern.begin(), pattern.end());
  buffer.push_back('\0');
  const int descriptor = mkstemp(buffer.data());
  if (descriptor < 0) refuse("MEMORY_TEMPORARY_FILE_FAILED");
  ::close(descriptor);
  return std::string(buffer.data());
}

std::string normalize_distribution(const std::string& name) {
  std::string result;
  bool pending_separator = false;
  for (const char character : name) {
    const char lower = static_cast<char>(std::tolower(static_cast<unsigned char>(character)));
    if (lower == '-' || lower == '_' || lower == '.') {
      pending_separator = !result.empty();
    } else {
      if (pending_separator) {
        result.push_back('-');
        pending_separator = false;
      }
      result.push_back(lower);
    }
  }
  return result;
}

struct DeclaredDependency {
  std::string name;
  std::string version;
};

bool is_cmake_keyword(const std::string& token) {
  static const std::set<std::string> kKeywords = {
      "REQUIRED",     "EXACT",   "QUIET",   "CONFIG",    "MODULE",
      "COMPONENTS",   "OPTIONAL_COMPONENTS", "NOSYSTEM", "GLOBAL", "NO_MODULE",
      "NAMES",        "PATHS",   "HINTS",   "REGISTRY_VIEW"};
  return kKeywords.count(token) != 0;
}

std::vector<DeclaredDependency> parse_cmake_declarations(const std::string& content) {
  std::vector<DeclaredDependency> declared;
  std::istringstream stream(content);
  std::string line;
  while (std::getline(stream, line)) {
    const std::size_t comment = line.find('#');
    if (comment != std::string::npos) line = line.substr(0, comment);
    const std::string trimmed = trim(line);
    if (trimmed.rfind("find_package", 0) != 0) continue;
    const std::size_t open = trimmed.find('(');
    if (open == std::string::npos) continue;
    const std::size_t close = trimmed.rfind(')');
    const std::string inner = close == std::string::npos
                                  ? trimmed.substr(open + 1)
                                  : trimmed.substr(open + 1, close - open - 1);
    std::istringstream tokens(inner);
    std::string name;
    if (!(tokens >> name)) continue;
    DeclaredDependency dependency{name, std::string()};
    std::string token;
    while (tokens >> token) {
      if (is_cmake_keyword(token)) continue;
      if (!token.empty() && std::isdigit(static_cast<unsigned char>(token.front())) != 0) {
        dependency.version = token;
        break;
      }
    }
    declared.push_back(dependency);
  }
  return declared;
}

std::vector<DeclaredDependency> declared_dependencies(
    const std::vector<MemoryFile>& files) {
  std::vector<DeclaredDependency> declared;
  for (const MemoryFile& file : files) {
    if (!ends_with(file.relative_path, "/body/CMakeLists.txt")) continue;
    const std::vector<DeclaredDependency> found = parse_cmake_declarations(file.content);
    declared.insert(declared.end(), found.begin(), found.end());
  }
  return declared;
}

std::string resolve_dependency_version(const std::string& name) {
  const std::string command =
      "pkg-config --modversion " + shell_quote(name) + " 2>/dev/null";
  std::string output;
  const int status = run_shell(command, output);
  if (!status_ok(status)) return std::string();
  return trim(output);
}

const char* harness_source() {
  return "#include <iostream>\n"
         "#include <sstream>\n"
         "#include <string>\n"
         "\n"
         "#include \"composition.hpp\"\n"
         "\n"
         "int main() {\n"
         "  std::ostringstream buffer;\n"
         "  buffer << std::cin.rdbuf();\n"
         "  std::cout << Composition::create_scenario(buffer.str());\n"
         "  return 0;\n"
         "}\n";
}

struct MemoryResource {
  MemoryFile file;
  std::string id;
};

}  // namespace

MemoryScenario load_memory_scenario(const MemoryPlan& plan) {
  std::vector<MemoryResource> resources;
  std::set<std::string> seen;
  for (const MemoryFile& file : plan.files) {
    if (!contains(file.relative_path, "/body/")) continue;
    const std::string id = resource_id(file.relative_path);
    if (seen.count(id) != 0) refuse("MEMORY_RESOURCE_COLLISION");
    if (digest(file.content) != file.digest) {
      refuse("MEMORY_RESOURCE_DIGEST_MISMATCH:" + file.relative_path);
    }
    seen.insert(id);
    resources.push_back(MemoryResource{file, id});
  }

  std::map<std::string, MemoryAdmittedDependency> admitted;
  for (const MemoryAdmittedDependency& entry : plan.admitted_external_dependencies) {
    admitted[normalize_distribution(entry.name)] = entry;
  }
  std::vector<MemoryExternalDependency> external_dependencies;
  std::vector<MemoryResourceAccess> dependency_accesses;
  for (const DeclaredDependency& declared : declared_dependencies(plan.files)) {
    const std::string key = normalize_distribution(declared.name);
    const auto found = admitted.find(key);
    if (found == admitted.end()) {
      refuse("MEMORY_EXTERNAL_DEPENDENCY_NOT_ADMITTED:" + key);
    }
    const std::string observed = resolve_dependency_version(declared.name);
    if (observed.empty()) {
      refuse("MEMORY_EXTERNAL_DEPENDENCY_VERSION_MISMATCH:" + key);
    }
    if ((!declared.version.empty() && declared.version != observed) ||
        (!found->second.version.empty() && found->second.version != observed)) {
      refuse("MEMORY_EXTERNAL_DEPENDENCY_VERSION_MISMATCH:" + key);
    }
    external_dependencies.push_back(MemoryExternalDependency{key, observed});
    MemoryResourceAccess access;
    access.kind = "installed-dependency";
    access.specifier = key;
    access.version = observed;
    dependency_accesses.push_back(access);
  }

  const MemoryReceipt* entry = nullptr;
  for (const MemoryReceipt& receipt : plan.receipts) {
    if (receipt.scenario_id == plan.selected_scenario_id) {
      entry = &receipt;
      break;
    }
  }
  if (entry == nullptr) refuse("MEMORY_SELECTED_SCENARIO_MISSING");
  const std::string entry_relative = entry->base + "/body/composition.hpp";
  const std::string entry_id = std::string(kOrigin) + entry_relative;
  if (seen.count(entry_id) == 0) refuse("MEMORY_RESOURCE_UNAVAILABLE:" + entry_id);

  std::vector<MemoryResourceAccess> accesses;
  std::vector<MemoryModuleEvidence> modules;
  for (const MemoryResource& resource : resources) {
    if (!is_module_source(resource.file.relative_path)) continue;
    MemoryResourceAccess access;
    access.kind = "resource";
    access.id = resource.id;
    access.digest = resource.file.digest;
    accesses.push_back(access);
    modules.push_back(MemoryModuleEvidence{resource.id, resource.file.digest});
  }
  accesses.insert(accesses.end(), dependency_accesses.begin(), dependency_accesses.end());

  const std::string work_directory = make_temp_directory();
  std::error_code cleanup_error;
  try {
    for (const MemoryResource& resource : resources) {
      const std::filesystem::path target =
          std::filesystem::path(work_directory) / body_suffix(resource.file.relative_path);
      std::filesystem::create_directories(target.parent_path(), cleanup_error);
      write_file(target.string(), resource.file.content);
    }

    const std::string harness_path =
        (std::filesystem::path(work_directory) / "sda_memory_harness.cpp").string();
    write_file(harness_path, harness_source());

    std::string command = std::getenv("SDA_CXX") != nullptr ? std::getenv("SDA_CXX") : "c++";
    if (command.empty()) command = "c++";
    std::ostringstream compile;
    compile << command << " -std=c++20 -O0 -I" << shell_quote(work_directory);
    for (const MemoryResource& resource : resources) {
      if (!is_translation_unit(resource.file.relative_path)) continue;
      compile << ' '
              << shell_quote(
                     (std::filesystem::path(work_directory) /
                      body_suffix(resource.file.relative_path))
                         .string());
    }
    compile << ' ' << shell_quote(harness_path);
    const std::string binary = make_temp_path("sda-memory-scenario-bin-");
    std::filesystem::remove(binary, cleanup_error);
    compile << " -o " << shell_quote(binary) << " 2>&1";

    std::string compile_output;
    const int compile_status = run_shell(compile.str(), compile_output);
    if (!status_ok(compile_status)) {
      std::filesystem::remove_all(work_directory, cleanup_error);
      refuse("MEMORY_MODULE_COMPILATION_FAILED:" + trim(compile_output));
    }
    std::filesystem::remove_all(work_directory, cleanup_error);

    MemoryScenario scenario;
    scenario.accesses = std::move(accesses);
    scenario.modules = std::move(modules);
    scenario.external_dependencies = std::move(external_dependencies);
    scenario.create_scenario = [binary](const JsonValue& context) -> JsonValue {
      const std::string payload = stringify_ordered_json(context);
      const std::string stdin_path = make_temp_path("sda-memory-stdin-");
      const std::string stderr_path = make_temp_path("sda-memory-stderr-");
      write_file(stdin_path, payload);
      const std::string command = shell_quote(binary) + " < " + shell_quote(stdin_path) +
                                  " 2> " + shell_quote(stderr_path);
      std::string output;
      const int status = run_shell(command, output);
      const std::string error_text = read_file(stderr_path);
      std::error_code removal_error;
      std::filesystem::remove(stdin_path, removal_error);
      std::filesystem::remove(stderr_path, removal_error);
      if (!status_ok(status)) {
        const std::string message = trim(error_text);
        refuse("MEMORY_SCENARIO_EXECUTION_FAILED:" +
               (message.empty() ? std::string("harness exited") : message));
      }
      try {
        return parse_ordered_json(output);
      } catch (...) {
        refuse("MEMORY_SCENARIO_OUTPUT_INVALID");
      }
    };
    return scenario;
  } catch (...) {
    std::filesystem::remove_all(work_directory, cleanup_error);
    throw;
  }
}

}  // namespace sda::graph
