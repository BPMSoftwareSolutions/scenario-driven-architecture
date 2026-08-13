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
#include <vector>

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

constexpr double kWindowWidth = 1100.0;
constexpr double kWindowHeight = 800.0;
constexpr double kTopBarHeight = 92.0;
constexpr double kMargin = 28.0;
constexpr double kCardRadius = 16.0;
constexpr double kControlRadius = 7.0;

Object color_hex(unsigned int rgb, double alpha = 1.0) {
  const double red = static_cast<double>((rgb >> 16) & 0xff) / 255.0;
  const double green = static_cast<double>((rgb >> 8) & 0xff) / 255.0;
  const double blue = static_cast<double>(rgb & 0xff) / 255.0;
  return send<Object>(klass("NSColor"), "colorWithCalibratedRed:green:blue:alpha:", red, green, blue, alpha);
}

void set_layer_style(Object view, unsigned int background_rgb, unsigned int border_rgb, double radius, double border_width = 1.0,
    bool shadow = false) {
  send_void(view, "setWantsLayer:", true);
  Object layer = send<Object>(view, "layer");
  send_void(layer, "setBackgroundColor:", send<Object>(color_hex(background_rgb), "CGColor"));
  send_void(layer, "setCornerRadius:", radius);
  send_void(layer, "setBorderWidth:", border_width);
  send_void(layer, "setBorderColor:", send<Object>(color_hex(border_rgb), "CGColor"));
  if (shadow) {
    send_void(layer, "setShadowOpacity:", 0.08);
    send_void(layer, "setShadowRadius:", 22.0);
    send_void(layer, "setShadowOffset:", Size{0, 8});
  }
}

void set_text_style(Object text_field, double size, bool bold, unsigned int color_rgb, bool centered = false, bool wraps = false) {
  const Object font = bold ? send<Object>(klass("NSFont"), "boldSystemFontOfSize:", size)
                           : send<Object>(klass("NSFont"), "systemFontOfSize:", size);
  send_void(text_field, "setFont:", font);
  send_void(text_field, "setTextColor:", color_hex(color_rgb));
  if (centered) send_void(text_field, "setAlignment:", static_cast<long>(2));
  if (wraps) {
    Object cell = send<Object>(text_field, "cell");
    if (cell) send_void(cell, "setWraps:", true);
  }
}

Object make_label(const Rect& frame, const std::string& text, double size, bool bold, unsigned int color_rgb, bool centered = false,
    bool wraps = false) {
  Object field = send<Object>(send<Object>(klass("NSTextField"), "alloc"), "initWithFrame:", frame);
  send_void(field, "setEditable:", false);
  send_void(field, "setSelectable:", false);
  send_void(field, "setBordered:", false);
  send_void(field, "setDrawsBackground:", false);
  send_void(field, "setStringValue:", native_string(text));
  set_text_style(field, size, bold, color_rgb, centered, wraps);
  return field;
}

Object make_input_field(const Rect& frame, const std::string& text, double size, unsigned int color_rgb) {
  Object field = send<Object>(send<Object>(klass("NSTextField"), "alloc"), "initWithFrame:", frame);
  send_void(field, "setEditable:", true);
  send_void(field, "setSelectable:", true);
  send_void(field, "setBezeled:", true);
  send_void(field, "setBordered:", true);
  send_void(field, "setDrawsBackground:", true);
  send_void(field, "setStringValue:", native_string(text));
  set_text_style(field, size, false, color_rgb);
  send_void(field, "setControlSize:", static_cast<long>(1));
  return field;
}

Object make_button(const Rect& frame, const std::string& title, unsigned int background_rgb, unsigned int foreground_rgb, bool primary = false) {
  Object button = send<Object>(send<Object>(klass("NSButton"), "alloc"), "initWithFrame:", frame);
  send_void(button, "setTitle:", native_string(title));
  send_void(button, "setBezelStyle:", static_cast<long>(1));
  send_void(button, "setBordered:", true);
  send_void(button, "setWantsLayer:", true);
  Object layer = send<Object>(button, "layer");
  send_void(layer, "setBackgroundColor:", send<Object>(color_hex(background_rgb), "CGColor"));
  send_void(layer, "setCornerRadius:", kControlRadius);
  send_void(layer, "setBorderWidth:", 1.0);
  send_void(layer, "setBorderColor:", send<Object>(color_hex(primary ? background_rgb : 0xd7dfeb), "CGColor"));
  send_void(button, "setContentTintColor:", color_hex(foreground_rgb));
  send_void(button, "setFont:", send<Object>(klass("NSFont"), "systemFontOfSize:", 13.0));
  return button;
}

Object make_panel(const Rect& frame, unsigned int background_rgb, unsigned int border_rgb, bool shadow = false) {
  Object view = send<Object>(send<Object>(klass("NSView"), "alloc"), "initWithFrame:", frame);
  set_layer_style(view, background_rgb, border_rgb, kCardRadius, 1.0, shadow);
  return view;
}

void set_text_value(Object control, const std::string& value) {
  send_void(control, "setStringValue:", native_string(value));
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

  const Rect window_frame{{0, 0}, {kWindowWidth, kWindowHeight}};
  Object window_alloc = send<Object>(klass("NSWindow"), "alloc");
  native_->window = send<Object>(window_alloc, "initWithContentRect:styleMask:backing:defer:",
      window_frame, static_cast<unsigned long>(1 | 2 | 8), static_cast<unsigned long>(2), false);
  send_void(native_->window, "setReleasedWhenClosed:", false);
  send_void(native_->window, "setTitle:", native_string(authority_.member("title").as_string()));
  native_->content = send<Object>(native_->window, "contentView");

  send_void(native_->content, "setWantsLayer:", true);
  send_void(send<Object>(native_->content, "layer"), "setBackgroundColor:", send<Object>(color_hex(0xEEF2F7), "CGColor"));
  send_void(native_->window, "setBackgroundColor:", color_hex(0xEEF2F7));

  const Rect topbar{{0, kWindowHeight - kTopBarHeight}, {kWindowWidth, kTopBarHeight}};
  Object topbar_view = make_panel(topbar, 0xffffff, 0xD7DFEB, false);
  send_void(topbar_view, "setAutoresizingMask:", static_cast<unsigned long>(2 | 1));
  send_void(native_->content, "addSubview:", topbar_view);

  Object brand = make_label({{kMargin, 28}, {36, 36}}, authority_.member("title").as_string().substr(0, 2), 13.0, true, 0xffffff, true);
  send_void(brand, "setWantsLayer:", true);
  send_void(send<Object>(brand, "layer"), "setBackgroundColor:", send<Object>(color_hex(0x111827), "CGColor"));
  send_void(send<Object>(brand, "layer"), "setCornerRadius:", 10.0);
  send_void(topbar_view, "addSubview:", brand);

  Object title = make_label({{kMargin + 48, 30}, {420, 34}}, authority_.member("title").as_string(), 36.0, true, 0x152033, false, false);
  send_void(topbar_view, "addSubview:", title);
  Object promise = make_label({{kMargin + 48, 10}, {620, 18}}, application_.experience.promise.empty()
      ? application_.experience.experienceId : application_.experience.promise, 13.0, false, 0x526176, false, true);
  send_void(topbar_view, "addSubview:", promise);

  const double card_width = kWindowWidth - (kMargin * 2.0);
  const Rect card_frame{{kMargin, 28}, {card_width, 652}};
  Object card = make_panel(card_frame, 0xffffff, 0xD7DFEB, true);
  send_void(native_->content, "addSubview:", card);

  Object heading = make_label({{28, 592}, {520, 30}}, "Capability execution", 19.0, true, 0x152033);
  send_void(card, "addSubview:", heading);

  double current_y = 536;
  for (const auto& information : application_.interaction.information) {
    Object info = make_label({{28, current_y}, {card_width - 56, 24}}, information.content, 14.0, false, 0x152033, false, true);
    send_void(card, "addSubview:", info);
    native_->controls.emplace("information:" + information.informationId,
        NativeControl{info, "information", information.informationId, "label", "cpp-appkit:information:" + information.informationId});
    current_y -= 54;
  }

  for (const auto& input : application_.interaction.inputs) {
    Object field_label = make_label({{28, current_y}, {240, 18}}, input.label, 13.0, true, 0x152033);
    send_void(card, "addSubview:", field_label);
    current_y -= 24;
    Object input_field = make_input_field({{28, current_y}, {card_width - 56, 44}}, display_value(state_.resolve(input.stateId)), 14.0, 0x152033);
    send_void(input_field, "setIdentifier:", native_string(input.inputId));
    if (!input.accessibleName.empty()) send_void(input_field, "setAccessibilityLabel:", native_string(input.accessibleName));
    send_void(card, "addSubview:", input_field);
    native_->controls.emplace("input:" + input.inputId,
        NativeControl{input_field, "input", input.inputId, "textbox", "cpp-appkit:input:" + input.inputId});
    current_y -= 62;
  }

  for (const auto& validation : application_.interaction.validation) {
    Object validation_label = make_label({{28, current_y}, {card_width - 56, 20}}, validation.message, 13.0, false, 0xA4231C, false, true);
    send_void(validation_label, "setHidden:", true);
    send_void(card, "addSubview:", validation_label);
    native_->controls.emplace("validation:" + validation.validationId,
        NativeControl{validation_label, "validation", validation.validationId, "label", "cpp-appkit:validation:" + validation.validationId});
    current_y -= 24;
  }

  current_y -= 2;
  double button_x = 28;
  const double button_width = 240;
  const double button_height = 34;
  for (const auto& action : application_.interaction.actions) {
    const unsigned int background = action.importance == "primary" ? 0x1E5CB3
        : action.importance == "destructive" ? 0xFFE2DF : 0xDFE8F5;
    const unsigned int foreground = action.importance == "primary" ? 0xffffff
        : action.importance == "destructive" ? 0x8D1A13 : 0x17243A;
    Object button = make_button({{button_x, current_y}, {button_width, button_height}}, action.label, background, foreground, action.importance == "primary");
    send_void(button, "setTarget:", native_->bridge);
    send_void(button, "setAction:", selector("sdaInvoke:"));
    send_void(button, "setIdentifier:", native_string(action.actionId));
    if (!action.accessibleName.empty()) send_void(button, "setAccessibilityLabel:", native_string(action.accessibleName));
    send_void(card, "addSubview:", button);
    native_->controls.emplace("action:" + action.actionId,
        NativeControl{button, "action", action.actionId, "button", "cpp-appkit:action:" + action.actionId});
    button_x += button_width + 12;
  }

  current_y -= 72;
  for (const auto& feedback : application_.interaction.feedback) {
    const unsigned int surface = feedback.feedbackId == "execution-error-feedback" ? 0xFFF1EF
        : feedback.feedbackId == "execution-status-feedback" ? 0xEDF4FF : 0xF4F7FB;
    const unsigned int accent = feedback.feedbackId == "execution-error-feedback" ? 0xA4231C
        : feedback.feedbackId == "execution-status-feedback" ? 0x1E5CB3 : 0x526176;
    Object feedback_label = make_label({{28, current_y + 46}, {240, 18}}, feedback.label, 13.0, true, 0x152033);
    send_void(card, "addSubview:", feedback_label);
    Object panel = make_panel({{28, current_y}, {card_width - 56, 40}}, surface, accent, false);
    send_void(card, "addSubview:", panel);
    Object value = make_label({{12, 8}, {card_width - 80, 22}}, display_value(state_.resolve(feedback.stateId)), 13.0, false, 0x152033, false, true);
    if (!feedback.accessibleName.empty()) send_void(value, "setAccessibilityLabel:", native_string(feedback.accessibleName));
    send_void(panel, "addSubview:", value);
    native_->controls.emplace("feedback:" + feedback.feedbackId,
        NativeControl{value, "feedback", feedback.feedbackId, "label", "cpp-appkit:feedback:" + feedback.feedbackId});
    current_y -= 64;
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
  for (const auto& validation : application_.interaction.validation) {
    if (const auto* control = native_control("validation", validation.validationId)) {
      const auto& failures = state_.validation.as_object();
      const auto found = failures.find(validation.validationId);
      const bool visible = found != failures.end();
      send_void(control->handle, "setHidden:", !visible);
      if (visible) send_void(control->handle, "setStringValue:", native_string(std::get<std::string>(found->second.value)));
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
