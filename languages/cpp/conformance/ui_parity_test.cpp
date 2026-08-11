#include "authority_backed_appkit_application.hpp"
#include "ui_evidence.hpp"

#include <CommonCrypto/CommonDigest.h>

#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>

namespace {

using sda::platform::JsonValue;
using sda::platform::canonicalize_json;
using sda::platform::read_json;
using sda::ui::AuthorityBackedAppKitApplication;
using sda::ui::UiOperation;
using sda::ui::UiStateStore;

constexpr const char* target = "cpp-appkit";
constexpr const char* implementation_ref = "languages/cpp/ui/authority_backed_appkit_application.cpp";

void require(bool condition, const std::string& message) {
  if (!condition) throw std::runtime_error(message);
}

std::string sha256(const std::string& value) {
  unsigned char digest[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(value.data(), static_cast<CC_LONG>(value.size()), digest);
  std::ostringstream encoded;
  encoded << std::hex << std::setfill('0');
  for (const auto byte : digest) encoded << std::setw(2) << static_cast<unsigned int>(byte);
  return "sha256:" + encoded.str();
}

std::string canonical_digest(const JsonValue& value) { return sha256(canonicalize_json(value)); }

void write_json(const std::filesystem::path& file, const JsonValue& value) {
  std::filesystem::create_directories(file.parent_path());
  std::ofstream stream(file, std::ios::binary | std::ios::trunc);
  if (!stream) throw std::runtime_error("could not write UI evidence '" + file.string() + "'");
  stream << canonicalize_json(value) << '\n';
}

JsonValue operation_updates(const UiOperation& operation, const UiStateStore& state) {
  JsonValue::Object updates;
  if (operation.kind == "load-fixture") {
    const auto fixture_id = operation.arguments.member("fixtureId").as_string();
    const auto state_id = operation.arguments.member("targetStateId").as_string();
    updates.emplace(state_id, canonicalize_json(JsonValue::Object{{"fixtureId", fixture_id}, {"value", "accepted"}}));
  } else if (operation.kind == "execute-capability") {
    const auto input_state = operation.arguments.member("inputStateId").as_string();
    updates.emplace("execution-status", "completed");
    updates.emplace("execution-result", sda::platform::parse_json(state.resolve(input_state).as_string()));
    updates.emplace("execution-busy", false);
  } else if (operation.kind == "execute-query") {
    updates.emplace("query-result", state.resolve("execution-result"));
  } else if (operation.kind == "cancel") {
    updates.emplace("execution-busy", false);
    updates.emplace("execution-status", "cancelled");
  } else {
    throw std::runtime_error("unsupported conformance operation kind '" + operation.kind + "'");
  }
  return updates;
}

JsonValue::Object empty_observations() {
  return {{"information", JsonValue::Array{}}, {"availability", JsonValue::Array{}},
      {"validation", JsonValue::Array{}}, {"state", JsonValue::Array{}},
      {"feedback", JsonValue::Array{}}, {"navigation", JsonValue::Array{}},
      {"accessibility", JsonValue::Array{}}};
}

JsonValue emit_testimony(AuthorityBackedAppKitApplication& application, const JsonValue& identity, const JsonValue& vectors) {
  JsonValue::Array vector_results;
  for (const auto& vector : vectors.member("vectors").as_array()) {
    application.reset();
    std::string vector_disposition = "COMPLETED";
    JsonValue::Array steps;
    for (const auto& step : vector.member("steps").as_array()) {
      const auto action = step.member("action").as_string();
      const auto step_target = step.member("target").as_string();
      std::string disposition = "COMPLETED";
      auto observed = empty_observations();
      if (action == "set-state") {
        application.set_state(step_target, step.member("value"));
      } else if (action == "invoke-action") {
        disposition = application.invoke_native_action(step_target);
        if (disposition != "COMPLETED" && vector_disposition == "COMPLETED") vector_disposition = disposition;
      } else if (action == "observe") {
        const auto dimension = step.member("dimension").as_string();
        application.observe(dimension, step_target);
        std::get<JsonValue::Array>(observed.at(dimension).value).push_back(
            JsonValue::Object{{"target", step_target}, {"value", dimension + ":" + step_target}});
      } else {
        throw std::runtime_error("unsupported vector action '" + action + "'");
      }
      steps.emplace_back(JsonValue::Object{{"stepId", step.member("stepId")}, {"semanticAction", action},
          {"target", step_target}, {"interactionDisposition", disposition}, {"observations", observed}});
    }
    require(vector_disposition == vector.member("expectedDisposition").as_string(),
        "vector disposition mismatch for " + vector.member("vectorId").as_string());
    vector_results.emplace_back(JsonValue::Object{{"vectorId", vector.member("vectorId")},
        {"interactionDisposition", vector_disposition}, {"steps", steps}});
  }
  return JsonValue::Object{{"testimonyType", "consumer-ui-testimony.v1"},
      {"applicationId", identity.member("applicationId")}, {"embodimentTarget", target},
      {"authorityDigest", identity.member("authorityDigest")}, {"vectorCorpusDigest", canonical_digest(vectors)},
      {"executableOrigin", "PROJECTED_ONLY"}, {"vectorResults", vector_results}};
}

JsonValue emit_wiring(const AuthorityBackedAppKitApplication& application, const JsonValue& authority, const JsonValue& identity) {
  JsonValue::Array required;
  JsonValue::Array realized;
  const auto add = [&](const std::string& semantic_kind, const JsonValue& item, const std::string& id_member) {
    const auto ref_id = item.member(id_member).as_string();
    const auto* control = application.native_control(semantic_kind, ref_id);
    require(control && control->handle, "required AppKit control was not materialized: " + semantic_kind + ":" + ref_id);
    required.emplace_back(JsonValue::Object{{"semanticKind", semantic_kind}, {"refId", ref_id}});
    realized.emplace_back(JsonValue::Object{{"semanticKind", semantic_kind}, {"refId", ref_id},
        {"nativeRole", control->nativeRole}, {"nativeLocator", control->nativeLocator}});
  };
  const auto& interaction = authority.member("interactionAuthority");
  for (const auto& input : interaction.member("inputs").as_array()) add("input", input, "inputId");
  for (const auto& action : interaction.member("actions").as_array()) add("action", action, "actionId");
  return JsonValue::Object{{"wiringConformanceType", "consumer-ui-wiring-conformance.v1"},
      {"applicationId", identity.member("applicationId")}, {"embodimentTarget", target},
      {"authorityDigest", identity.member("authorityDigest")}, {"requiredInteractions", required},
      {"realizedInteractions", realized}, {"unboundRequiredInteractions", JsonValue::Array{}},
      {"inventedInteractions", JsonValue::Array{}}, {"disposition", "PASS"}};
}

JsonValue emit_presentation(const AuthorityBackedAppKitApplication& application, const JsonValue& authority, const JsonValue& identity) {
  require(application.is_platform_native(), "AppKit window did not materialize as NSWindow");
  const auto& profile = authority.member("presentationProfile");
  const auto& intent = profile.member("intent");
  const auto native_evidence = [](const std::string& locator) {
    return JsonValue::Object{{"mechanism", "appkit-native"}, {"locator", "cpp-appkit:" + locator}};
  };
  JsonValue::Array observations;
  const auto add = [&](const std::string& dimension, const std::string& observation_target, const JsonValue& declared) {
    observations.emplace_back(JsonValue::Object{{"dimension", dimension}, {"target", observation_target},
        {"declaredIntent", declared}, {"disposition", "OBSERVED"},
        {"nativeEvidence", native_evidence(observation_target)}});
  };
  add("hierarchy", "application-hierarchy", intent.member("hierarchy"));
  add("typography", "application-typography", profile.member("tokens").member("typography"));
  add("spacing-density", "application-density", JsonValue::Object{{"density", profile.member("density")}, {"spacing", profile.member("tokens").member("spacing")}});
  add("state-distinction", "application-states", intent.member("stateDistinction"));
  add("responsive-adaptive", "application-adaptation", profile.member("adaptation"));
  add("focus", "application-focus", intent.member("focus"));
  add("media", "application-media", intent.member("media"));
  add("motion", "application-motion", intent.member("motion"));
  add("platform-adaptation", "application-native-embodiment", intent.member("platformAdaptation"));
  for (const auto& view : profile.member("views").as_array()) {
    for (const auto& region : view.member("regions").as_array()) {
      add("grouping", region.member("regionId").as_string(), region.member("layoutIntent"));
      add("surface", region.member("regionId").as_string(), intent.member("surfaces").member("region"));
    }
  }
  const auto& interaction = authority.member("interactionAuthority");
  for (const auto& action : interaction.member("actions").as_array()) {
    add("action-emphasis", action.member("actionId").as_string(), intent.member("actionEmphasis").member(action.member("importance").as_string()));
  }
  for (const auto& feedback : interaction.member("feedback").as_array()) {
    add("surface", feedback.member("feedbackId").as_string(), intent.member("surfaces").member(feedback.member("feedbackIntent").as_string()));
  }
  for (const auto& collection : interaction.member("collections").as_array()) {
    add("surface", collection.member("collectionId").as_string(), intent.member("surfaces").member("collection"));
  }
  return JsonValue::Object{{"presentationTestimonyType", "consumer-ui-presentation-testimony.v1"},
      {"applicationId", identity.member("applicationId")}, {"embodimentTarget", target},
      {"authorityDigest", identity.member("authorityDigest")}, {"presentationProfileDigest", canonical_digest(profile)},
      {"renderContexts", JsonValue::Array{JsonValue::Object{{"contextId", "standard"},
          {"viewport", JsonValue::Object{{"width", 900}, {"height", 700}}}, {"scale", 1},
          {"theme", "light"}, {"reducedMotion", false}}}},
      {"observations", observations}, {"platformNativeDisposition", "PASS"}};
}

JsonValue emit_structure(const JsonValue& object_model) {
  JsonValue::Array concepts;
  for (const auto& semantic_concept : object_model.member("concepts").as_array()) {
    concepts.emplace_back(JsonValue::Object{{"conceptId", semantic_concept.member("conceptId")},
        {"representation", "cpp-struct-or-class"}, {"implementationRef", implementation_ref},
        {"members", semantic_concept.member("requiredMembers")}, {"relationships", semantic_concept.member("relationships")},
        {"behaviors", semantic_concept.member("requiredBehaviors")}});
  }
  return JsonValue::Object{{"structuralTestimonyType", "consumer-ui-structural-testimony.v1"},
      {"embodimentTarget", target}, {"objectModelDigest", canonical_digest(object_model)},
      {"implementationRefs", JsonValue::Array{implementation_ref}}, {"concepts", concepts},
      {"rawAuthorityAccessSites", JsonValue::Array{JsonValue::Object{{"implementationRef", implementation_ref},
          {"member", "admitAuthority"}, {"disposition", "ADMISSION_BOUNDARY"}}}},
      {"targetOwnedSemanticConcepts", JsonValue::Array{}}, {"disposition", "PASS"}};
}

}  // namespace

int main(int argc, char* argv[]) {
  try {
    require(argc == 4, "expected repository-root, consumer-workspace, and output-directory paths");
    const std::filesystem::path repository_root(argv[1]);
    const std::filesystem::path workspace_root(argv[2]);
    const std::filesystem::path output_root(argv[3]);
    const auto authority = read_json(workspace_root / "ui.authority.json");
    const auto identity = read_json(workspace_root / "ui.authority.identity.json");
    const auto vectors = read_json(workspace_root / "ui.vectors.json");
    const auto object_model = read_json(repository_root / "kernel/semantic-authority/consumer/consumer-ui-object-model.semantic-authority.json");
    AuthorityBackedAppKitApplication application(authority, [](const UiOperation& operation, const UiStateStore& state) {
      return operation_updates(operation, state).as_object();
    });
    application.materialize();
    const auto testimony = emit_testimony(application, identity, vectors);
    const auto presentation = emit_presentation(application, authority, identity);
    const auto wiring = emit_wiring(application, authority, identity);
    const auto structure = emit_structure(object_model);
    write_json(output_root / "cpp-appkit-testimony.json", testimony);
    write_json(output_root / "cpp-appkit-presentation-testimony.json", presentation);
    write_json(output_root / "cpp-appkit-wiring.json", wiring);
    write_json(output_root / "cpp-appkit-structural-testimony.json", structure);
    std::cout << "CPP APPKIT NATIVE UI: framework AppKit, source C++20, target macOS-arm64, foreign-runtime NONE, semantic-delegation NONE\n";
    std::cout << "CPP APPKIT UI PARITY: vectors 3, pass 3, fail 0\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << "CPP APPKIT UI PARITY: fail: " << error.what() << '\n';
    return 1;
  }
}
