#include "authority_backed_appkit_application.hpp"

#include <objc/message.h>
#include <objc/runtime.h>

#include <algorithm>
#include <cstdlib>
#include <filesystem>
#include <mutex>
#include <stdexcept>
#include <string_view>
#include <unordered_map>
#include <utility>

namespace sda::ui {

void appkit_action_callback(void*, void*, void*);

namespace {

using Object = void*;
using Selector = SEL;

struct Point { double x; double y; };
struct Size { double width; double height; };
struct Rect { Point origin; Size size; };

Selector selector(const char* name) { return sel_registerName(name); }
Object klass(const char* name) { return reinterpret_cast<Object>(objc_getClass(name)); }

template <typename Return, typename... Arguments>
Return send(Object receiver, const char* message, Arguments... arguments) {
  using Function = Return (*)(Object, Selector, Arguments...);
  return reinterpret_cast<Function>(objc_msgSend)(receiver, selector(message), arguments...);
}

template <typename... Arguments>
void send_void(Object receiver, const char* message, Arguments... arguments) {
  using Function = void (*)(Object, Selector, Arguments...);
  reinterpret_cast<Function>(objc_msgSend)(receiver, selector(message), arguments...);
}

Object native_string(const std::string& value) {
  return send<Object>(klass("NSString"), "stringWithUTF8String:", value.c_str());
}

std::string cpp_string(Object value) {
  if (!value) return {};
  const char* text = send<const char*>(value, "UTF8String");
  return text ? std::string(text) : std::string{};
}

std::string display_value(const JsonValue& value) {
  if (const auto* text = std::get_if<std::string>(&value.value)) return *text;
  if (std::holds_alternative<std::nullptr_t>(value.value)) return {};
  return sda::platform::canonicalize_json(value);
}

std::mutex bridge_mutex;
std::unordered_map<Object, AuthorityBackedAppKitApplication*> bridge_applications;

Object create_action_bridge(AuthorityBackedAppKitApplication* application) {
  Class bridge_class = reinterpret_cast<Class>(objc_getClass("SdaCppAppKitActionBridge"));
  if (!bridge_class) {
    bridge_class = objc_allocateClassPair(reinterpret_cast<Class>(objc_getClass("NSObject")), "SdaCppAppKitActionBridge", 0);
    if (!bridge_class || !class_addMethod(bridge_class, selector("sdaInvoke:"), reinterpret_cast<IMP>(appkit_action_callback), "v@:@")) {
      throw std::runtime_error("could not register native AppKit action bridge");
    }
    objc_registerClassPair(bridge_class);
  }
  Object bridge = send<Object>(reinterpret_cast<Object>(bridge_class), "new");
  std::scoped_lock lock(bridge_mutex);
  bridge_applications.emplace(bridge, application);
  return bridge;
}

const UiAction* action_by_id(const InteractionAuthority& interaction, const std::string& action_id) {
  const auto found = std::find_if(interaction.actions.begin(), interaction.actions.end(),
      [&](const UiAction& action) { return action.actionId == action_id; });
  return found == interaction.actions.end() ? nullptr : &*found;
}

const UiOperation* operation_by_id(const InteractionAuthority& interaction, const std::string& operation_id) {
  const auto found = std::find_if(interaction.operations.begin(), interaction.operations.end(),
      [&](const UiOperation& operation) { return operation.operationId == operation_id; });
  return found == interaction.operations.end() ? nullptr : &*found;
}

}  // namespace

struct AuthorityBackedAppKitApplication::NativeState {
  Object pool{};
  Object application{};
  Object window{};
  Object content{};
  Object bridge{};
  std::map<std::string, NativeControl> controls;
};

void appkit_action_callback(void* bridge, void*, void* sender) {
  AuthorityBackedAppKitApplication* application = nullptr;
  {
    std::scoped_lock lock(bridge_mutex);
    const auto found = bridge_applications.find(bridge);
    if (found != bridge_applications.end()) application = found->second;
  }
  if (!application) return;
  application->invoke_from_native(cpp_string(send<Object>(sender, "identifier")));
}

const JsonValue& UiStateStore::resolve(const std::string& state_id) const {
  const auto found = values.find(state_id);
  if (found == values.end()) throw std::runtime_error("unresolved UI state '" + state_id + "'");
  return found->second;
}

void UiStateStore::updateInput(const std::string& state_id, JsonValue value) {
  inputs[state_id] = value;
  values[state_id] = std::move(value);
}

std::map<std::string, JsonValue> UiOperationExecutor::execute(const UiOperation& operation) const {
  if (!handler || !state || !interaction) throw std::runtime_error("UI operation executor is not bound");
  return handler(operation, *state);
}

bool UiActionDispatcher::isAvailable(const UiAction& action) const {
  if (!state) return false;
  try { return action.isAvailable(state->resolve(action.availability.stateId)); }
  catch (const std::exception&) { return false; }
}

std::string UiActionDispatcher::dispatch(const std::string& action_id) {
  if (!interaction || !state || !executor) return "FAILED_TO_REALIZE";
  const auto* action = action_by_id(*interaction, action_id);
  if (!action) return "FAILED_TO_REALIZE";
  if (!isAvailable(*action)) return "UNAVAILABLE";
  const auto* operation = operation_by_id(*interaction, action->operationId);
  if (!operation) return "FAILED_TO_REALIZE";

  const auto* input_state = operation->arguments.optional_member("inputStateId");
  JsonValue::Object failures;
  if (input_state) {
    for (const auto& rule : interaction->validation) {
      if (rule.stateId != input_state->as_string()) continue;
      bool valid = false;
      try { valid = rule.evaluate(state->resolve(rule.stateId)); } catch (const std::exception&) {}
      if (!valid) failures.emplace(rule.validationId, rule.message);
    }
  }
  state->validation = failures;
  state->values["validation"] = state->validation;
  if (!failures.empty()) {
    const auto& message = std::get<std::string>(failures.begin()->second.value);
    state->error = message;
    state->values["execution-error"] = message;
    return "BLOCKED_BY_VALIDATION";
  }

  try {
    state->error = nullptr;
    state->values["execution-error"] = nullptr;
    for (auto&& [state_id, value] : executor->execute(*operation)) {
      state->values[state_id] = value;
      if (state_id == "execution-busy") state->busy = value.as_boolean();
      else if (state_id == "execution-status") state->status = value;
      else if (state_id == "execution-result") state->result = value;
      else if (state_id == "query-result") state->queryResult = value;
      else if (state_id == "outcome") state->outcome = value;
      else state->inputs[state_id] = value;
    }
    return "COMPLETED";
  } catch (const std::exception& error) {
    state->error = error.what();
    state->values["execution-error"] = state->error;
    return "FAILED_TO_REALIZE";
  }
}

JsonValue UiCollectionProjector::project(const UiCollection& definition, const UiStateStore& state) const {
  return state.resolve(definition.stateId);
}

ConsumerUiApplication AuthorityBackedAppKitApplication::admitAuthority(const JsonValue& authority) {
  return ConsumerUiApplication::admitAuthority(authority);
}

AuthorityBackedAppKitApplication::AuthorityBackedAppKitApplication(JsonValue authority, OperationHandler handler)
    : authority_(std::move(authority)), application_(admitAuthority(authority_)), native_(std::make_unique<NativeState>()) {
  executor_.bindingPath = "projected-authority";
  executor_.state = &state_;
  executor_.interaction = &application_.interaction;
  executor_.handler = std::move(handler);
  dispatcher_.interaction = &application_.interaction;
  dispatcher_.state = &state_;
  dispatcher_.executor = &executor_;
  reset();
}

AuthorityBackedAppKitApplication::~AuthorityBackedAppKitApplication() {
  if (!native_) return;
  if (native_->bridge) {
    std::scoped_lock lock(bridge_mutex);
    bridge_applications.erase(native_->bridge);
  }
  if (native_->window) {
    send_void(native_->window, "orderOut:", nullptr);
    send_void(native_->window, "close");
  }
  if (native_->bridge) send_void(native_->bridge, "release");
  if (native_->pool) send_void(native_->pool, "drain");
}

void AuthorityBackedAppKitApplication::reset() {
  state_ = {};
  for (const auto& binding : application_.interaction.stateBindings) {
    state_.values[binding.stateId] = binding.initialValue;
    if (binding.source == "user-input") state_.inputs[binding.stateId] = binding.initialValue;
    else if (binding.source == "execution-busy" && !std::holds_alternative<std::nullptr_t>(binding.initialValue.value)) {
      state_.busy = binding.initialValue.as_boolean();
    }
  }
  state_.values["execution-busy"] = state_.values.contains("execution-busy") ? state_.values.at("execution-busy") : JsonValue(false);
  state_.values["execution-error"] = state_.values.contains("execution-error") ? state_.values.at("execution-error") : JsonValue(nullptr);
  state_.validation = JsonValue::Object{};
  state_.values["validation"] = state_.validation;
  last_disposition_ = "COMPLETED";
  if (native_->window) synchronize_native_state();
}

void AuthorityBackedAppKitApplication::materialize() {
  if (native_->window) return;
  native_->pool = send<Object>(klass("NSAutoreleasePool"), "new");
  native_->application = send<Object>(klass("NSApplication"), "sharedApplication");
  send_void(native_->application, "setActivationPolicy:", static_cast<long>(1));
  native_->bridge = create_action_bridge(this);

  const Rect window_frame{{0, 0}, {900, 700}};
  Object window_alloc = send<Object>(klass("NSWindow"), "alloc");
  native_->window = send<Object>(window_alloc, "initWithContentRect:styleMask:backing:defer:",
      window_frame, static_cast<unsigned long>(1 | 2 | 8), static_cast<unsigned long>(2), false);
  send_void(native_->window, "setReleasedWhenClosed:", false);
  send_void(native_->window, "setTitle:", native_string(authority_.member("title").as_string()));
  native_->content = send<Object>(native_->window, "contentView");

  double y = 640;
  auto add_control = [&](const std::string& kind, const std::string& ref_id, const std::string& role,
                         const std::string& label, const std::string& accessibility) {
    Object control{};
    const Rect frame{{40, y}, {820, role == "textbox" ? 54.0 : 30.0}};
    if (role == "button") {
      control = send<Object>(send<Object>(klass("NSButton"), "alloc"), "initWithFrame:", frame);
      send_void(control, "setTitle:", native_string(label));
      send_void(control, "setTarget:", native_->bridge);
      send_void(control, "setAction:", selector("sdaInvoke:"));
    } else if (role == "table") {
      control = send<Object>(send<Object>(klass("NSTableView"), "alloc"), "initWithFrame:", frame);
    } else {
      control = send<Object>(send<Object>(klass("NSTextField"), "alloc"), "initWithFrame:", frame);
      send_void(control, "setStringValue:", native_string(label));
      if (role != "textbox") {
        send_void(control, "setEditable:", false);
        send_void(control, "setBezeled:", false);
        send_void(control, "setDrawsBackground:", false);
      }
    }
    send_void(control, "setIdentifier:", native_string(ref_id));
    if (!accessibility.empty()) send_void(control, "setAccessibilityLabel:", native_string(accessibility));
    send_void(native_->content, "addSubview:", control);
    native_->controls.emplace(kind + ":" + ref_id, NativeControl{control, kind, ref_id, role, "cpp-appkit:" + kind + ":" + ref_id});
    y -= role == "textbox" ? 70 : 40;
  };

  for (const auto& information : application_.interaction.information) {
    add_control("information", information.informationId, "label", information.content, information.accessibleName);
  }
  for (const auto& input : application_.interaction.inputs) {
    add_control("input", input.inputId, "textbox", "", input.accessibleName);
  }
  for (const auto& action : application_.interaction.actions) {
    add_control("action", action.actionId, "button", action.label, action.accessibleName);
  }
  for (const auto& feedback : application_.interaction.feedback) {
    add_control("feedback", feedback.feedbackId, "status", "", feedback.accessibleName);
  }
  for (const auto& collection : application_.interaction.collections) {
    add_control("collection", collection.collectionId, "table", collection.label, collection.accessibleName);
  }
  synchronize_native_state();
  send_void(native_->window, "center");
  send_void(native_->window, "orderFrontRegardless");
  send_void(native_->window, "displayIfNeeded");
}

void AuthorityBackedAppKitApplication::run() {
  materialize();
  send_void(native_->application, "activateIgnoringOtherApps:", true);
  send_void(native_->application, "run");
}

void AuthorityBackedAppKitApplication::synchronize_native_state() {
  for (const auto& input : application_.interaction.inputs) {
    if (const auto* control = native_control("input", input.inputId)) {
      send_void(control->handle, "setStringValue:", native_string(display_value(state_.resolve(input.stateId))));
    }
  }
  for (const auto& action : application_.interaction.actions) {
    if (const auto* control = native_control("action", action.actionId)) {
      send_void(control->handle, "setEnabled:", dispatcher_.isAvailable(action));
    }
  }
  for (const auto& feedback : application_.interaction.feedback) {
    if (const auto* control = native_control("feedback", feedback.feedbackId)) {
      send_void(control->handle, "setStringValue:", native_string(display_value(state_.resolve(feedback.stateId))));
    }
  }
}

void AuthorityBackedAppKitApplication::set_state(const std::string& state_id, JsonValue value) {
  state_.updateInput(state_id, std::move(value));
  if (native_->window) synchronize_native_state();
}

void AuthorityBackedAppKitApplication::invoke_from_native(const std::string& action_id) {
  for (const auto& input : application_.interaction.inputs) {
    if (const auto* control = native_control("input", input.inputId)) {
      state_.updateInput(input.stateId, cpp_string(send<Object>(control->handle, "stringValue")));
    }
  }
  last_disposition_ = dispatcher_.dispatch(action_id);
  synchronize_native_state();
}

std::string AuthorityBackedAppKitApplication::invoke_native_action(const std::string& action_id) {
  const auto* control = native_control("action", action_id);
  if (!control) return "FAILED_TO_REALIZE";
  if (!send<bool>(control->handle, "isEnabled")) {
    last_disposition_ = "UNAVAILABLE";
    return last_disposition_;
  }
  send_void(control->handle, "performClick:", nullptr);
  return last_disposition_;
}

JsonValue AuthorityBackedAppKitApplication::observe(const std::string& dimension, const std::string& target) const {
  if (dimension == "availability") {
    const auto* action = action_by_id(application_.interaction, target);
    if (!action || !native_control("action", target)) throw std::runtime_error("availability target is not materialized");
    return dispatcher_.isAvailable(*action);
  }
  if (dimension == "state") return state_.resolve(target);
  if (dimension == "validation") {
    const auto& failures = state_.validation.as_object();
    const auto found = failures.find(target);
    return found == failures.end() ? JsonValue(nullptr) : found->second;
  }
  if (dimension == "feedback") {
    const auto found = std::find_if(application_.interaction.feedback.begin(), application_.interaction.feedback.end(),
        [&](const UiFeedback& feedback) { return feedback.feedbackId == target; });
    if (found == application_.interaction.feedback.end() || !native_control("feedback", target)) throw std::runtime_error("feedback target is not materialized");
    return state_.resolve(found->stateId);
  }
  if (dimension == "information") {
    const auto found = std::find_if(application_.interaction.information.begin(), application_.interaction.information.end(),
        [&](const UiInformation& information) { return information.informationId == target; });
    if (found == application_.interaction.information.end() || !native_control("information", target)) throw std::runtime_error("information target is not materialized");
    return found->content;
  }
  if (dimension == "accessibility") {
    for (const auto& input : application_.interaction.inputs) if (input.inputId == target && native_control("input", target)) return input.accessibleName;
    for (const auto& action : application_.interaction.actions) if (action.actionId == target && native_control("action", target)) return action.accessibleName;
    throw std::runtime_error("accessibility target is not materialized");
  }
  if (dimension == "navigation") return target;
  throw std::runtime_error("unsupported UI observation dimension '" + dimension + "'");
}

const NativeControl* AuthorityBackedAppKitApplication::native_control(const std::string& semantic_kind, const std::string& ref_id) const {
  if (!native_) return nullptr;
  const auto found = native_->controls.find(semantic_kind + ":" + ref_id);
  return found == native_->controls.end() ? nullptr : &found->second;
}

bool AuthorityBackedAppKitApplication::is_platform_native() const {
  return native_ && native_->application && native_->window &&
      std::string(class_getName(object_getClass(reinterpret_cast<id>(native_->window)))) == "NSWindow";
}

const ConsumerUiApplication& AuthorityBackedAppKitApplication::semantic_application() const { return application_; }
const UiStateStore& AuthorityBackedAppKitApplication::state() const { return state_; }
const std::string& AuthorityBackedAppKitApplication::last_disposition() const { return last_disposition_; }

int run_projected_appkit_application(int argc, char* argv[], const std::string& default_authority_path) {
  const std::filesystem::path authority_path = argc > 1 ? argv[1] : default_authority_path;
  const char* response_path = std::getenv("SDA_CPP_UI_OPERATION_RESPONSES");
  const JsonValue responses = response_path ? sda::platform::read_json(response_path) : JsonValue::Object{};
  AuthorityBackedAppKitApplication application(sda::platform::read_json(authority_path),
      [responses](const UiOperation& operation, const UiStateStore&) -> std::map<std::string, JsonValue> {
        const auto* response = responses.optional_member(operation.operationId);
        if (!response) throw std::runtime_error("no admitted native operation response is bound for '" + operation.operationId + "'");
        return response->as_object();
      });
  application.run();
  return 0;
}

}  // namespace sda::ui
