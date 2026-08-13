// generated from ui-protocol-binding-model.v1; do not edit
#pragma once
#include <functional>
#include <string>
#include <vector>
namespace sda::ui::generated {
inline constexpr auto protocol_type = "sda-ui-presentation-ir.v3";
inline constexpr auto protocol_schema_digest = "sha256:a075cd28d63f51500018549feacca600f2dacb769c06f386c559d9e39b2f8f53";
enum class capability_category { composition, content, interaction, adaptation, accessibility, profile, token };
enum class evidence_capability { accessibility, adaptation, observation };
struct ui_capability_requirement { std::string capability_id; capability_category category; std::vector<std::string> source_refs; std::vector<evidence_capability> evidence_requirements; };
struct ui_embodiment_plan_v1 { std::string plan_type; std::string canonical_digest; };
using sha256_hex = std::function<std::string(const std::string&)>;
inline std::string digest_canonical_json(const std::string& value, const sha256_hex& digest) { return "sha256:" + digest(value); }
}
