#include "consumer_platform.hpp"

#include <CommonCrypto/CommonDigest.h>
#include <fcntl.h>
#include <unistd.h>

#include <any>
#include <array>
#include <cerrno>
#include <cstring>
#include <limits>
#include <optional>
#include <stdexcept>
#include <system_error>
#include <utility>

namespace sda::platform {
namespace {

constexpr std::string_view missing_capability = "MISSING_SDA_PLATFORM_CAPABILITY";

std::string disposition_name(sda::generated::Disposition disposition) {
  switch (disposition) {
    case sda::generated::Disposition::completed: return "completed";
    case sda::generated::Disposition::terminated: return "terminated";
    case sda::generated::Disposition::rejected: return "rejected";
    case sda::generated::Disposition::failed: return "failed";
  }
  throw PlatformCapabilityError("unknown execution disposition");
}

class ContractValidator final : public sda::execution::ContractValidator {
 public:
  explicit ContractValidator(const AdmittedConsumerPlatform& platform) : platform_(platform) {}
  std::any admit(const sda::generated::ContractReference& contract, const std::any& value) override {
    try {
      return platform_.admit_contract(contract, std::any_cast<const JsonValue&>(value));
    } catch (const sda::execution::ContractAdmissionError&) {
      throw;
    } catch (const std::exception& error) {
      throw sda::execution::ContractAdmissionError(error.what());
    }
  }
 private:
  const AdmittedConsumerPlatform& platform_;
};

class AuthorityResolver final : public sda::execution::ExecutionAuthorityResolver {
 public:
  sda::execution::ExecutionAuthority resolve(const sda::generated::ScenarioEvent& event) override {
    return sda::execution::ExecutionAuthority{.execution_authority_id = event.execution_authority_id};
  }
};

class SemanticExecutor final : public sda::execution::SemanticExecutor {
 public:
  explicit SemanticExecutor(const AdmittedConsumerPlatform& platform) : platform_(platform) {}
  std::any execute(const sda::execution::ExecutionAuthority& authority, const std::any& input) override {
    return platform_.execute_authority(authority, std::any_cast<const JsonValue&>(input));
  }
 private:
  const AdmittedConsumerPlatform& platform_;
};

class ExecutionObserver final : public sda::execution::ExecutionObserver {
 public:
  explicit ExecutionObserver(AdmittedConsumerPlatform& platform) : platform_(platform) {}
  void observe(sda::execution::ExecutionStepObservation observation) override {
    platform_.observe(std::move(observation));
  }
 private:
  AdmittedConsumerPlatform& platform_;
};

class ExecutionClock final : public sda::execution::ExecutionClock {
 public:
  std::string now() override { return "2026-08-11T00:00:00Z"; }
};

JsonValue transform_expression(
    const JsonValue& expression,
    const std::map<std::string, JsonValue>& scope) {
  const auto operation = expression.member("op").as_string("transformation op");
  if (operation == "literal") return expression.member("value");
  if (operation == "path") {
    const auto from = expression.member("from").as_string("path.from");
    const auto found = scope.find(from);
    if (found == scope.end()) throw PlatformCapabilityError("unknown transformation scope: " + from);
    JsonValue value = found->second;
    const auto* path = expression.optional_member("path");
    if (!path || path->as_string("path.path").empty()) return value;
    std::size_t start = 0;
    const auto text = path->as_string("path.path");
    while (start <= text.size()) {
      const auto end = text.find('.', start);
      value = value.member(text.substr(start, end == std::string::npos ? std::string::npos : end - start));
      if (end == std::string::npos) break;
      start = end + 1;
    }
    return value;
  }
  if (operation == "map") {
    const auto source = transform_expression(expression.member("from"), scope).as_array("map source");
    const auto alias = expression.member("as").as_string("map.as");
    JsonValue::Array result;
    result.reserve(source.size());
    for (const auto& item : source) {
      auto nested = scope;
      nested.insert_or_assign(alias, item);
      result.push_back(transform_expression(expression.member("value"), nested));
    }
    return result;
  }
  throw PlatformCapabilityError(std::string(missing_capability) + ": transformation operation " + operation);
}

std::string sha256(const std::vector<std::byte>& content) {
  if (content.size() > std::numeric_limits<CC_LONG>::max()) throw PlatformCapabilityError("artifact exceeds native SHA-256 input limit");
  std::array<unsigned char, CC_SHA256_DIGEST_LENGTH> digest{};
  CC_SHA256(content.data(), static_cast<CC_LONG>(content.size()), digest.data());
  constexpr char digits[] = "0123456789abcdef";
  std::string encoded;
  encoded.reserve(digest.size() * 2);
  for (const auto value : digest) {
    encoded.push_back(digits[value >> 4]);
    encoded.push_back(digits[value & 0x0f]);
  }
  return encoded;
}

void validate_segment(const std::string& segment) {
  if (segment.empty() || segment == "." || segment == ".." || std::filesystem::path(segment).is_absolute() || segment.find('/') != std::string::npos) {
    throw PlatformCapabilityError("unsafe artifact path segment");
  }
}

}  // namespace

AdmittedConsumerPlatform::AdmittedConsumerPlatform(
    std::map<std::string, JsonValue> schemas,
    std::map<std::string, SemanticHandler> authorities)
    : schemas_(std::move(schemas)), authorities_(std::move(authorities)) {}

JsonValue AdmittedConsumerPlatform::read_document(const std::filesystem::path& path) const {
  return read_json(path);
}

std::string AdmittedConsumerPlatform::canonicalize(const JsonValue& value) const {
  return canonicalize_json(value);
}

JsonValue AdmittedConsumerPlatform::admit_schema(const JsonValue& schema, const JsonValue& value) const {
  if (schema.optional_member("$ref")) throw PlatformCapabilityError(std::string(missing_capability) + ": external schema references");
  const auto* type = schema.optional_member("type");
  if (!type || type->as_string("schema.type") != "object") return value;
  const auto& object = value.as_object("admitted value");
  const auto* properties_value = schema.optional_member("properties");
  const JsonValue::Object empty_properties;
  const auto& properties = properties_value ? properties_value->as_object("schema.properties") : empty_properties;
  if (const auto* required = schema.optional_member("required")) {
    for (const auto& item : required->as_array("schema.required")) {
      const auto name = item.as_string("required property");
      if (!object.contains(name)) throw sda::execution::ContractAdmissionError("missing " + name);
    }
  }
  if (const auto* additional = schema.optional_member("additionalProperties"); additional && !additional->as_boolean("schema.additionalProperties")) {
    for (const auto& [name, ignored] : object) {
      static_cast<void>(ignored);
      if (!properties.contains(name)) throw sda::execution::ContractAdmissionError("additional property " + name);
    }
  }
  for (const auto& [name, definition] : properties) {
    const auto found = object.find(name);
    if (found == object.end()) continue;
    const auto* property_type = definition.optional_member("type");
    if (property_type && property_type->as_string("property.type") == "string") {
      const auto& text = found->second.as_string(name);
      if (const auto* minimum = definition.optional_member("minLength"); minimum && text.size() < static_cast<std::size_t>(minimum->as_number("property.minLength"))) {
        throw sda::execution::ContractAdmissionError(name + " is too short");
      }
    }
  }
  return value;
}

JsonValue AdmittedConsumerPlatform::project_transition(const JsonValue& binding, const JsonValue&) const {
  return binding.member("output");
}

JsonValue AdmittedConsumerPlatform::project_runtime(const JsonValue& authority) const {
  return authority;
}

std::string AdmittedConsumerPlatform::deliver_interface(const std::string& encoded, const SemanticHandler& handler) const {
  return canonicalize(handler(parse_json(encoded)));
}

void AdmittedConsumerPlatform::deliver_artifact(const JsonValue& value, std::ostream& output) const {
  output << canonicalize(value) << '\n';
}

std::string AdmittedConsumerPlatform::deliver_scenario_interface(
    const std::string& encoded,
    const sda::generated::Scenario& scenario,
    const std::string& execution_id) {
  observations_.clear();
  ContractValidator validator(*this);
  AuthorityResolver resolver;
  SemanticExecutor executor(*this);
  sda::execution::CanonicalDispositionResolver dispositions;
  ExecutionObserver observer(*this);
  ExecutionClock clock;
  sda::execution::ScenarioKernel kernel(validator, resolver, executor, dispositions, observer, clock);
  const auto execution = kernel.execute(scenario, sda::execution::ExecuteOptions{
      .execution_id = execution_id,
      .root_execution_id = execution_id,
      .input = parse_json(encoded)});
  if (!execution.disposition) throw PlatformCapabilityError("scenario execution has no disposition");
  const JsonValue outcome = execution.outcome ? std::any_cast<JsonValue>(*execution.outcome) : JsonValue(nullptr);
  return canonicalize(JsonValue::Object{
      {"disposition", disposition_name(*execution.disposition)},
      {"outcome", outcome}});
}

JsonValue AdmittedConsumerPlatform::admit_contract(
    const sda::generated::ContractReference& contract,
    const JsonValue& value) const {
  const auto found = schemas_.find(contract.contract_id);
  if (found == schemas_.end()) throw PlatformCapabilityError(std::string(missing_capability) + ": schema " + contract.contract_id);
  return admit_schema(found->second, value);
}

JsonValue AdmittedConsumerPlatform::execute_authority(
    const sda::execution::ExecutionAuthority& authority,
    const JsonValue& input) const {
  const auto found = authorities_.find(authority.execution_authority_id);
  if (found == authorities_.end()) throw PlatformCapabilityError(std::string(missing_capability) + ": authority " + authority.execution_authority_id);
  return found->second(input);
}

void AdmittedConsumerPlatform::observe(sda::execution::ExecutionStepObservation observation) {
  observations_.push_back(std::move(observation));
}

const std::vector<sda::execution::ExecutionStepObservation>& AdmittedConsumerPlatform::observations() const {
  return observations_;
}

JsonValue SemanticTransformationEngine::transform(const JsonValue& expression, const JsonValue& input) const {
  return transform_expression(expression, {{"input", input}});
}

ArtifactReference AtomicFilesystemArtifactStore::store(
    const std::vector<std::byte>& content,
    const std::filesystem::path& root,
    const std::vector<std::string>& segments) const {
  if (segments.empty()) throw PlatformCapabilityError("artifact path requires at least one segment");
  auto target = root;
  for (const auto& segment : segments) {
    validate_segment(segment);
    target /= segment;
  }
  std::filesystem::create_directories(target.parent_path());
  auto pattern = (target.parent_path() / ".sda-artifact-XXXXXX").string();
  std::vector<char> temporary(pattern.begin(), pattern.end());
  temporary.push_back('\0');
  const int descriptor = mkstemp(temporary.data());
  if (descriptor < 0) throw std::system_error(errno, std::generic_category(), "cannot create artifact temporary file");
  const auto cleanup = [&] { close(descriptor); unlink(temporary.data()); };
  std::size_t written = 0;
  while (written < content.size()) {
    const auto count = write(descriptor, content.data() + written, content.size() - written);
    if (count <= 0) {
      cleanup();
      throw std::system_error(errno, std::generic_category(), "cannot write artifact");
    }
    written += static_cast<std::size_t>(count);
  }
  const int sync_result = fsync(descriptor);
  const int close_result = close(descriptor);
  if (sync_result != 0 || close_result != 0) {
    unlink(temporary.data());
    throw std::system_error(errno, std::generic_category(), "cannot flush artifact");
  }
  if (rename(temporary.data(), target.c_str()) != 0) {
    unlink(temporary.data());
    throw std::system_error(errno, std::generic_category(), "cannot atomically publish artifact");
  }
  return ArtifactReference{.path = target, .sha256 = sha256(content)};
}

}  // namespace sda::platform
