#pragma once

#include "consumer_ui_model.hpp"

#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <string>

namespace sda::ui {

struct UiStateStore {
  std::map<std::string, JsonValue> inputs;
  bool busy{};
  JsonValue status, error, result, queryResult, outcome, validation;
  std::map<std::string, JsonValue> values;
  const JsonValue& resolve(const std::string& state_id) const;
  void updateInput(const std::string& state_id, JsonValue value);
};

using OperationHandler = std::function<std::map<std::string, JsonValue>(const UiOperation&, const UiStateStore&)>;

struct UiOperationExecutor {
  std::string bindingPath;
  UiStateStore* state{};
  const InteractionAuthority* interaction{};
  OperationHandler handler;
  std::map<std::string, JsonValue> execute(const UiOperation& operation) const;
};

struct UiActionDispatcher {
  const InteractionAuthority* interaction{};
  UiStateStore* state{};
  UiOperationExecutor* executor{};
  bool isAvailable(const UiAction& action) const;
  std::string dispatch(const std::string& action_id);
};

struct UiCollectionProjector {
  std::vector<UiCollection> definitions;
  std::vector<UiStateBinding> stateBindings;
  std::vector<JsonValue> collections;
  JsonValue project(const UiCollection& definition, const UiStateStore& state) const;
};

struct NativeControl {
  void* handle{};
  std::string semanticKind;
  std::string refId;
  std::string nativeRole;
  std::string nativeLocator;
};

class AuthorityBackedAppKitApplication {
 public:
  AuthorityBackedAppKitApplication(JsonValue authority, OperationHandler handler);
  ~AuthorityBackedAppKitApplication();
  AuthorityBackedAppKitApplication(const AuthorityBackedAppKitApplication&) = delete;
  AuthorityBackedAppKitApplication& operator=(const AuthorityBackedAppKitApplication&) = delete;

  static ConsumerUiApplication admitAuthority(const JsonValue& authority);
  void materialize();
  void run();
  void reset();
  void set_state(const std::string& state_id, JsonValue value);
  std::string invoke_native_action(const std::string& action_id);
  JsonValue observe(const std::string& dimension, const std::string& target) const;
  const NativeControl* native_control(const std::string& semantic_kind, const std::string& ref_id) const;
  bool is_platform_native() const;
  const ConsumerUiApplication& semantic_application() const;
  const UiStateStore& state() const;
  const std::string& last_disposition() const;

 private:
  struct NativeState;
  JsonValue authority_;
  ConsumerUiApplication application_;
  UiStateStore state_;
  UiOperationExecutor executor_;
  UiActionDispatcher dispatcher_;
  std::unique_ptr<NativeState> native_;
  std::string last_disposition_{"COMPLETED"};

  void synchronize_native_state();
  void invoke_from_native(const std::string& action_id);
  friend void appkit_action_callback(void*, void*, void*);
};

int run_projected_appkit_application(int argc, char* argv[], const std::string& default_authority_path);

}  // namespace sda::ui
