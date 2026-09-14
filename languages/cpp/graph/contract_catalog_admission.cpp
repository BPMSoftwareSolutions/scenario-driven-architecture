#include "contract_catalog_admission.hpp"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <regex>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "platform/sha256.hpp"

namespace sda::graph {
namespace {

const std::set<std::string>& supported_keywords() {
  static const std::set<std::string> keywords = {
      "$schema", "$id", "title", "description", "default", "examples", "$comment",
      "$defs", "$anchor", "$dynamicAnchor", "$vocabulary", "format", "contentEncoding",
      "contentMediaType", "contentSchema", "deprecated", "readOnly", "writeOnly", "type",
      "const", "enum", "minLength", "maxLength", "pattern", "minimum", "maximum",
      "minItems", "maxItems", "uniqueItems", "items", "contains", "required",
      "properties", "additionalProperties", "allOf", "anyOf", "oneOf", "not", "if",
      "then", "else", "$ref"};
  return keywords;
}

const JsonValue* member(const JsonValue& value, std::string_view key) {
  if (!value.is_object()) return nullptr;
  return value.as_object().find(key);
}

std::string file_name(const std::string& reference) {
  const auto index = reference.find_last_of('/');
  return index == std::string::npos ? reference : reference.substr(index + 1);
}

std::string unescape_pointer_segment(const std::string& segment) {
  std::string result;
  result.reserve(segment.size());
  for (std::size_t index = 0; index < segment.size(); ++index) {
    if (segment[index] == '~' && index + 1 < segment.size()) {
      if (segment[index + 1] == '1') {
        result.push_back('/');
        index += 1;
        continue;
      }
      if (segment[index + 1] == '0') {
        result.push_back('~');
        index += 1;
        continue;
      }
    }
    result.push_back(segment[index]);
  }
  return result;
}

bool is_integral_number(const JsonValue* value) {
  if (value == nullptr || !value->is_number()) return false;
  const double number = value->as_number();
  return std::isfinite(number) && std::floor(number) == number;
}

bool type_matches(const std::string& name, const JsonValue& value) {
  if (name == "object") return value.is_object();
  if (name == "array") return value.is_array();
  if (name == "string") return value.is_string();
  if (name == "integer") {
    return value.is_number() && std::isfinite(value.as_number()) &&
           std::floor(value.as_number()) == value.as_number();
  }
  if (name == "number") return value.is_number();
  if (name == "boolean") return value.is_boolean();
  if (name == "null") return value.is_null();
  return false;
}

std::size_t code_point_length(const std::string& text) {
  std::size_t count = 0;
  for (const unsigned char character : text) {
    if ((character & 0xc0u) != 0x80u) count += 1;
  }
  return count;
}

}  // namespace

JsonValue platform_semantic_value_schema() {
  JsonObject schema;
  schema.set("$schema", JsonValue("https://json-schema.org/draft/2020-12/schema"));
  schema.set("$id",
             JsonValue("https://schemas.scenario-driven.dev/kernel/semantic-value.v1.schema.json"));
  JsonValue::Array one_of;
  for (const char* type : {"null", "boolean", "number", "string", "array", "object"}) {
    JsonObject member_schema;
    member_schema.set("type", JsonValue(type));
    one_of.push_back(JsonValue(std::move(member_schema)));
  }
  schema.set("oneOf", JsonValue(std::move(one_of)));
  return JsonValue(std::move(schema));
}

ContractCatalogAdmission::ContractCatalogAdmission(const JsonValue& contract_catalog) {
  const JsonValue* contracts = member(contract_catalog, "contracts");
  if (contracts == nullptr || !contracts->is_object()) {
    throw std::runtime_error("MISSING_SDA_PLATFORM_CAPABILITY: contract schema authority is absent.");
  }
  for (const auto& [contract_id, entry] : contracts->as_object().entries()) {
    const JsonValue* schema = member(entry, "schema");
    if (!entry.is_object() || schema == nullptr || !schema->is_object()) {
      throw std::runtime_error("CONTRACT_AUTHORITY_INVALID: '" + contract_id + "'.");
    }
    const JsonValue* declared_digest = member(entry, "schemaDigest");
    if (declared_digest != nullptr && declared_digest->is_string() &&
        !declared_digest->as_string().empty()) {
      std::string declared = declared_digest->as_string();
      if (declared.rfind("sha256:", 0) == 0) declared = declared.substr(7);
      const std::string observed =
          sda::platform::sha256_hex(stringify_ordered_json(*schema));
      std::string lowered_observed = observed;
      std::string lowered_declared = declared;
      std::transform(lowered_observed.begin(), lowered_observed.end(), lowered_observed.begin(),
                     [](unsigned char character) { return static_cast<char>(std::tolower(character)); });
      std::transform(lowered_declared.begin(), lowered_declared.end(), lowered_declared.begin(),
                     [](unsigned char character) { return static_cast<char>(std::tolower(character)); });
      if (lowered_observed != lowered_declared) {
        const JsonValue* schema_id = member(entry, "schemaId");
        const std::string subject =
            (schema_id != nullptr && schema_id->is_string() && !schema_id->as_string().empty())
                ? schema_id->as_string()
                : contract_id;
        throw std::runtime_error("CONTRACT_AUTHORITY_DIGEST_MISMATCH: '" + subject + "'");
      }
    }
    schemas_[contract_id] = *schema;
    register_aliases(entry, *schema);
  }
  if (schemas_.find("semantic-value.v1") == schemas_.end()) {
    schemas_["semantic-value.v1"] = platform_semantic_value_schema();
  }
}

void ContractCatalogAdmission::register_aliases(const JsonValue& entry, const JsonValue& schema) {
  const JsonValue* aliases[] = {member(entry, "schemaRef"), member(entry, "schemaId"),
                                member(schema, "$id")};
  for (const JsonValue* alias : aliases) {
    if (alias == nullptr || !alias->is_string() || alias->as_string().empty()) continue;
    const std::string& text = alias->as_string();
    if (documents_.find(text) == documents_.end()) documents_.emplace(text, schema);
    const std::string name = file_name(text);
    if (!name.empty() && documents_.find(name) == documents_.end()) {
      documents_.emplace(name, schema);
    }
  }
}

bool ContractCatalogAdmission::admits(const std::string& contract_id, const JsonValue& value) const {
  const auto found = schemas_.find(contract_id);
  if (found == schemas_.end()) {
    throw std::runtime_error("MISSING_SDA_PLATFORM_CAPABILITY: schema '" + contract_id +
                             "' is unavailable.");
  }
  return matches_schema(found->second, value, found->second, std::set<std::string>{});
}

ContractCatalogAdmission::ResolvedSchema ContractCatalogAdmission::resolve_reference(
    const std::string& reference, const JsonValue& root, bool& resolved) const {
  resolved = false;
  std::string document_reference = reference;
  std::string fragment;
  const auto hash = reference.find('#');
  if (hash != std::string::npos) {
    document_reference = reference.substr(0, hash);
    fragment = reference.substr(hash + 1);
  }
  const JsonValue* document = nullptr;
  if (document_reference.empty()) {
    document = &root;
  } else {
    const auto found = documents_.find(document_reference);
    if (found == documents_.end()) return {};
    document = &found->second;
  }
  const JsonValue* target = document;
  std::size_t start = 0;
  while (start <= fragment.size()) {
    const auto next = fragment.find('/', start);
    const std::string raw = fragment.substr(
        start, next == std::string::npos ? std::string::npos : next - start);
    if (!raw.empty()) {
      const std::string segment = unescape_pointer_segment(raw);
      if (target->is_array()) {
        bool numeric = !segment.empty();
        std::size_t index = 0;
        for (const char character : segment) {
          if (character < '0' || character > '9') {
            numeric = false;
            break;
          }
          index = index * 10u + static_cast<std::size_t>(character - '0');
        }
        if (!numeric || index >= target->as_array().size()) return {};
        target = &target->as_array()[index];
      } else if (target->is_object()) {
        target = target->as_object().find(segment);
      } else {
        return {};
      }
      if (target == nullptr) return {};
    }
    if (next == std::string::npos) break;
    start = next + 1;
  }
  if (target == nullptr || !target->is_object()) return {};
  resolved = true;
  return ResolvedSchema{target, document};
}

bool ContractCatalogAdmission::matches_schema(const JsonValue& schema, const JsonValue& value,
                                              const JsonValue& root,
                                              std::set<std::string> seen) const {
  if (!schema.is_object()) return false;
  for (const auto& [keyword, unused] : schema.as_object().entries()) {
    if (supported_keywords().find(keyword) == supported_keywords().end()) return false;
  }

  const JsonValue* reference = member(schema, "$ref");
  if (reference != nullptr && reference->is_string() && seen.find(reference->as_string()) == seen.end()) {
    bool resolved = false;
    const ResolvedSchema target = resolve_reference(reference->as_string(), root, resolved);
    if (!resolved || target.schema == nullptr || target.root == nullptr) return false;
    std::set<std::string> next = seen;
    next.insert(reference->as_string());
    if (!matches_schema(*target.schema, value, *target.root, std::move(next))) return false;
  }

  const JsonValue* constant = member(schema, "const");
  if (constant != nullptr && !(value == *constant)) return false;

  const JsonValue* enum_value = member(schema, "enum");
  if (enum_value != nullptr && enum_value->is_array()) {
    bool matched = false;
    for (const JsonValue& candidate : enum_value->as_array()) {
      if (value == candidate) {
        matched = true;
        break;
      }
    }
    if (!matched) return false;
  }

  const JsonValue* all_of = member(schema, "allOf");
  if (all_of != nullptr) {
    if (!all_of->is_array()) return false;
    for (const JsonValue& conjunct : all_of->as_array()) {
      if (!conjunct.is_object()) return false;
      if (!matches_schema(conjunct, value, root, seen)) return false;
    }
  }

  const JsonValue* any_of = member(schema, "anyOf");
  if (any_of != nullptr) {
    if (!any_of->is_array()) return false;
    bool matched = false;
    for (const JsonValue& branch : any_of->as_array()) {
      if (branch.is_object() && matches_schema(branch, value, root, seen)) {
        matched = true;
        break;
      }
    }
    if (!matched) return false;
  }

  const JsonValue* one_of = member(schema, "oneOf");
  if (one_of != nullptr) {
    if (!one_of->is_array()) return false;
    int matched = 0;
    for (const JsonValue& branch : one_of->as_array()) {
      if (branch.is_object() && matches_schema(branch, value, root, seen)) matched += 1;
    }
    if (matched != 1) return false;
  }

  const JsonValue* negated = member(schema, "not");
  if (negated != nullptr && negated->is_object() && matches_schema(*negated, value, root, seen)) {
    return false;
  }

  const JsonValue* condition = member(schema, "if");
  if (condition != nullptr) {
    const bool satisfied = condition->is_object() && matches_schema(*condition, value, root, seen);
    const JsonValue* branch = member(schema, satisfied ? "then" : "else");
    if (branch != nullptr && branch->is_object() && !matches_schema(*branch, value, root, seen)) {
      return false;
    }
  }

  const JsonValue* expected_type = member(schema, "type");
  if (expected_type != nullptr && !expected_type->is_null()) {
    bool matched = false;
    if (expected_type->is_array()) {
      for (const JsonValue& candidate : expected_type->as_array()) {
        if (type_matches(candidate.is_string() ? candidate.as_string() : std::string(), value)) {
          matched = true;
          break;
        }
      }
    } else {
      matched = type_matches(expected_type->is_string() ? expected_type->as_string() : std::string(),
                             value);
    }
    if (!matched) return false;
  }

  if (value.is_string()) {
    const std::string& text = value.as_string();
    if (const JsonValue* minimum = member(schema, "minLength")) {
      if (!is_integral_number(minimum) ||
          code_point_length(text) < static_cast<std::size_t>(minimum->as_number())) {
        return false;
      }
    }
    if (const JsonValue* maximum = member(schema, "maxLength")) {
      if (!is_integral_number(maximum) ||
          code_point_length(text) > static_cast<std::size_t>(maximum->as_number())) {
        return false;
      }
    }
    if (const JsonValue* pattern = member(schema, "pattern")) {
      if (!pattern->is_string()) return false;
      try {
        if (!std::regex_search(text, std::regex(pattern->as_string()))) return false;
      } catch (const std::regex_error&) {
        return false;
      }
    }
  }

  if (value.is_number()) {
    const double number = value.as_number();
    if (const JsonValue* minimum = member(schema, "minimum")) {
      if (!minimum->is_number() || number < minimum->as_number()) return false;
    }
    if (const JsonValue* maximum = member(schema, "maximum")) {
      if (!maximum->is_number() || number > maximum->as_number()) return false;
    }
  }

  if (value.is_array()) {
    const auto& items = value.as_array();
    if (const JsonValue* minimum = member(schema, "minItems")) {
      if (!is_integral_number(minimum) ||
          items.size() < static_cast<std::size_t>(minimum->as_number())) {
        return false;
      }
    }
    if (const JsonValue* maximum = member(schema, "maxItems")) {
      if (!is_integral_number(maximum) ||
          items.size() > static_cast<std::size_t>(maximum->as_number())) {
        return false;
      }
    }
    const JsonValue* unique = member(schema, "uniqueItems");
    if (unique != nullptr && unique->is_boolean() && unique->as_boolean()) {
      for (std::size_t index = 0; index < items.size(); ++index) {
        for (std::size_t other = index + 1; other < items.size(); ++other) {
          if (items[index] == items[other]) return false;
        }
      }
    }
    if (const JsonValue* item_schema = member(schema, "items")) {
      if (item_schema->is_object()) {
        for (const JsonValue& item : items) {
          if (!matches_schema(*item_schema, item, root, seen)) return false;
        }
      }
    }
    if (const JsonValue* contains_schema = member(schema, "contains")) {
      if (contains_schema->is_object()) {
        bool found = false;
        for (const JsonValue& item : items) {
          if (matches_schema(*contains_schema, item, root, seen)) {
            found = true;
            break;
          }
        }
        if (!found) return false;
      }
    }
  }

  if (value.is_object()) {
    const JsonValue* required = member(schema, "required");
    if (required != nullptr) {
      if (!required->is_array()) return false;
      for (const JsonValue& name : required->as_array()) {
        if (!name.is_string() || !value.as_object().contains(name.as_string())) return false;
      }
    }
    const JsonValue* declared_properties = member(schema, "properties");
    const JsonObject* properties = nullptr;
    if (declared_properties != nullptr) {
      if (!declared_properties->is_object()) return false;
      properties = &declared_properties->as_object();
    }
    const JsonValue* additional = member(schema, "additionalProperties");
    if (additional != nullptr && additional->is_boolean() && !additional->as_boolean()) {
      for (const auto& [key, unused] : value.as_object().entries()) {
        if (properties == nullptr || !properties->contains(key)) return false;
      }
    }
    if (properties != nullptr) {
      for (const auto& [key, child_schema] : properties->entries()) {
        const JsonValue* candidate = value.as_object().find(key);
        if (candidate == nullptr || !child_schema.is_object()) continue;
        if (!matches_schema(child_schema, *candidate, root, seen)) return false;
      }
    }
  }

  return true;
}

}  // namespace sda::graph
