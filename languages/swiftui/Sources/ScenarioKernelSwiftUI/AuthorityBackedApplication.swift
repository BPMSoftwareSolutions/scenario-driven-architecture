import Foundation
import SwiftUI

/** Generic SwiftUI renderer. SwiftUI view/state mechanics remain below the authority boundary. */
public struct AuthorityBackedApplication: View {
  private let authorityURL: URL; private let platformOrigin: URL
  @State private var application: ConsumerUiApplication?; @State private var failure: String?
  public init(authorityURL: URL, platformOrigin: URL) { self.authorityURL = authorityURL; self.platformOrigin = platformOrigin }
  public var body: some View {
    Group { if let application { AuthorityView(application: application, gateway: HttpUiPlatformGateway(origin: platformOrigin)) } else if let failure { Text(failure).accessibilityLabel("UI authority admission failure") } else { ProgressView() } }
      .task { do { application = try ConsumerUiApplication.admitAuthority(Data(contentsOf: authorityURL)) } catch { failure = error.localizedDescription } }
  }
}

private struct AuthorityView: View {
  let application: ConsumerUiApplication; @StateObject private var state: UiStateStore
  private let dispatcher: UiActionDispatcher; private let collections: UiCollectionProjector
  init(application: ConsumerUiApplication, gateway: UiPlatformGateway) {
    self.application = application; let state = UiStateStore(application.interaction); _state = StateObject(wrappedValue: state)
    let executor = UiOperationExecutor(interaction: application.interaction, state: state, gateway: gateway)
    dispatcher = UiActionDispatcher(interaction: application.interaction, state: state, executor: executor)
    collections = UiCollectionProjector(interaction: application.interaction, state: state)
  }
  var body: some View {
    let view = application.presentation.views.first { $0.viewId == application.interaction.startViewId }!
    ScrollView { VStack(alignment: .leading, spacing: 20) {
      Text(application.title).font(.system(size: tokenSize("display", fallback: 36), weight: .bold)).accessibilityAddTraits(.isHeader).accessibilityIdentifier("presentation:page-title")
      Text(application.experience.promise).foregroundStyle(.secondary)
      ForEach(view.regions ?? []) { region in GroupBox(region.title) { regionBody(region) }.padding(.vertical, 2).background(color("contentSurface", fallback: "#FFFFFF")).clipShape(RoundedRectangle(cornerRadius: tokenNumber(application.presentation.tokens.shape["panelRadius"], fallback: 10))).accessibilityIdentifier("region:\(region.regionId)") }
    }.padding(tokenNumber(application.presentation.tokens.spacing["lg"], fallback: 20)).accessibilityIdentifier("application:\(application.applicationId)") }
      .background(color("pageSurface", fallback: "#EEF2F7"))
  }
  @ViewBuilder private func regionBody(_ region: UiRegion) -> some View {
    if region.layoutIntent == "row" { HStack(alignment: .top) { items(region) } }
    else { VStack(alignment: .leading, spacing: 12) { items(region) } }
  }
  @ViewBuilder private func items(_ region: UiRegion) -> some View { ForEach(region.elements) { reference in semantic(reference) } }
  @ViewBuilder private func semantic(_ reference: UiSemanticReference) -> some View {
    let definition = application.interaction.resolveDefinition(reference)
    switch reference.semanticKind {
    case "information": let value = definition as! UiInformation; Text(value.content).accessibilityLabel(value.accessibleName).accessibilityIdentifier("information:\(value.informationId)")
    case "input": input(definition as! UiInput)
    case "action": action(definition as! UiAction)
    case "feedback": feedback(definition as! UiFeedback)
    default: collection(definition as! UiCollection)
    }
  }
  private func input(_ value: UiInput) -> some View {
    let binding = Binding(get: { state.inputs[value.stateId] ?? "" }, set: { state.updateInput(value.stateId, $0) })
    return VStack(alignment: .leading) { Text(value.label).font(.headline); if value.inputIntent == "structured-text" { TextEditor(text: binding).frame(minHeight: 150).border(.secondary).accessibilityLabel(value.accessibleName).accessibilityIdentifier("input:\(value.inputId)") } else { TextField(value.label, text: binding).textFieldStyle(.roundedBorder).accessibilityLabel(value.accessibleName).accessibilityIdentifier("input:\(value.inputId)") }; ForEach(Array(state.validation.values.filter { $0.stateId == value.stateId }), id: \.validationId) { rule in Text(rule.message).foregroundStyle(.red).accessibilityIdentifier("validation:\(rule.validationId)") } }.accessibilityElement(children: .contain)
  }
  @ViewBuilder private func action(_ value: UiAction) -> some View {
    if value.importance == "primary" { Button(value.label) { Task { await dispatcher.dispatch(value) } }.buttonStyle(.borderedProminent).disabled(!dispatcher.isAvailable(value)).accessibilityLabel(value.accessibleName).accessibilityIdentifier("action:\(value.actionId)") }
    else if value.importance == "destructive" { Button(value.label, role: .destructive) { Task { await dispatcher.dispatch(value) } }.buttonStyle(.bordered).disabled(!dispatcher.isAvailable(value)).accessibilityLabel(value.accessibleName).accessibilityIdentifier("action:\(value.actionId)") }
    else { Button(value.label) { Task { await dispatcher.dispatch(value) } }.buttonStyle(.bordered).disabled(!dispatcher.isAvailable(value)).accessibilityLabel(value.accessibleName).accessibilityIdentifier("action:\(value.actionId)") }
  }
  private func feedback(_ value: UiFeedback) -> some View { let resolved = state.resolve(application.interaction.state(value.stateId)).display; return VStack(alignment: .leading) { Text(value.label).font(.headline); Text(resolved).textSelection(.enabled).accessibilityLabel(value.accessibleName).accessibilityValue(resolved).accessibilityIdentifier("feedback:\(value.feedbackId)") }.padding(8).background(value.feedbackIntent == "error" ? color("errorSurface", fallback: "#FFF1EF") : value.feedbackIntent == "status" ? color("statusSurface", fallback: "#EDF4FF") : color("supportingSurface", fallback: "#F4F7FB")) }
  private func collection(_ value: UiCollection) -> some View { let rows = collections.project(value); return VStack(alignment: .leading) { Text(value.label).font(.headline); Grid(alignment: .leading) { GridRow { ForEach(value.fields, id: \.fieldId) { Text($0.label).bold() } }; ForEach(Array(rows.enumerated()), id: \.offset) { rowIndex, row in GridRow { ForEach(value.fields, id: \.fieldId) { field in let display = row.atPath(field.path).display; Text(display).accessibilityValue(display).accessibilityIdentifier("collection:\(value.collectionId):row:\(rowIndex):field:\(field.fieldId)") } } } } }.accessibilityElement(children: .contain).accessibilityLabel(value.accessibleName).accessibilityIdentifier("collection:\(value.collectionId)") }

  private func tokenSize(_ role: String, fallback: Double) -> Double { if case .object(let values)? = application.presentation.tokens.typography[role] { return tokenNumber(values["size"], fallback: fallback) }; return fallback }
  private func tokenNumber(_ value: JsonValue?, fallback: Double) -> Double { if case .number(let number)? = value { return number }; return fallback }
  private func color(_ role: String, fallback: String) -> Color { if case .string(let value)? = application.presentation.tokens.colors[role] { return Color(hex: value) }; return Color(hex: fallback) }
}

private extension Color {
  init(hex: String) { let value = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")); let number = UInt64(value, radix: 16) ?? 0; self.init(.sRGB, red: Double((number >> 16) & 0xff) / 255, green: Double((number >> 8) & 0xff) / 255, blue: Double(number & 0xff) / 255, opacity: 1) }
}
