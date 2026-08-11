import Foundation

public enum JsonValue: Codable, Equatable {
  case null, bool(Bool), number(Double), string(String), array([JsonValue]), object([String: JsonValue])
  public init(from decoder: Decoder) throws {
    let box = try decoder.singleValueContainer()
    if box.decodeNil() { self = .null }
    else if let value = try? box.decode(Bool.self) { self = .bool(value) }
    else if let value = try? box.decode(Double.self) { self = .number(value) }
    else if let value = try? box.decode(String.self) { self = .string(value) }
    else if let value = try? box.decode([JsonValue].self) { self = .array(value) }
    else { self = .object(try box.decode([String: JsonValue].self)) }
  }
  public func encode(to encoder: Encoder) throws {
    var box = encoder.singleValueContainer()
    switch self { case .null: try box.encodeNil(); case .bool(let value): try box.encode(value); case .number(let value): try box.encode(value); case .string(let value): try box.encode(value); case .array(let value): try box.encode(value); case .object(let value): try box.encode(value) }
  }
  public var display: String { switch self { case .null: ""; case .bool(let value): String(value); case .number(let value): String(value); case .string(let value): value; default: String(data: (try? JSONEncoder().encode(self)) ?? Data(), encoding: .utf8) ?? "" } }
  public func atPath(_ path: String?) -> JsonValue { (path ?? "").split(separator: ".").reduce(self) { current, key in if case .object(let values) = current { values[String(key)] ?? .null } else { .null } } }
}

public struct ConsumerUiApplication: Codable {
  public let applicationId: String; public let title: String
  public let experience: ExperienceAuthority; public let interaction: InteractionAuthority; public let presentation: PresentationProfile
  enum CodingKeys: String, CodingKey { case applicationId, title; case experience = "experienceAuthority"; case interaction = "interactionAuthority"; case presentation = "presentationProfile" }
  public static func admitAuthority(_ data: Data) throws -> ConsumerUiApplication { try JSONDecoder().decode(Self.self, from: data) }
}
public struct ExperienceAuthority: Codable { public let experienceId: String; public let capabilityBinding: String?; public let promise: String; public let conditions: [ExperienceCondition] }
public struct ExperienceCondition: Codable { public let conditionId: String; public let assertion: String; enum CodingKeys: String, CodingKey { case conditionId; case assertion = "statement" } }
public struct Accessibility: Codable { public let name: String; public let live: String? }
public struct UiStateBinding: Codable { public let stateId: String; public let source: String; public let path: String?; public let initialValue: JsonValue? }
public struct UiInformation: Codable { public let informationId: String; public let content: String; public let importance: String; public let accessibility: Accessibility; public var accessibleName: String { accessibility.name } }
public struct UiInput: Codable { public let inputId: String; public let stateId: String; public let label: String; public let inputIntent: String; public let accessibility: Accessibility; public var accessibleName: String { accessibility.name } }
public struct ActionAvailability: Codable { public let stateId: String; public let `operator`: String; public let value: JsonValue; public func evaluate(_ state: UiStateStore, interaction: InteractionAuthority) -> Bool { let equal = state.resolve(interaction.state(stateId)) == value; return `operator` == "equals" ? equal : !equal } }
public struct UiAction: Codable { public let actionId: String; public let operationId: String; public let label: String; public let importance: String; public let availability: ActionAvailability; public let accessibility: Accessibility; public var accessibleName: String { accessibility.name }; public func isAvailable(_ state: UiStateStore, interaction: InteractionAuthority) -> Bool { availability.evaluate(state, interaction: interaction) } }
public struct UiQueryParameterBinding: Codable { public let parameter: String; public let stateId: String }
public struct UiOperation: Codable { public let operationId: String; public let kind: String; public let fixtureId: String?; public let targetStateId: String?; public let inputStateId: String?; public let queryId: String?; public let parameterBindings: [UiQueryParameterBinding]?; public var arguments: [String: JsonValue] { [:] } }
public struct UiValidationRule: Codable { public let validationId: String; public let stateId: String; public let rule: String; public let message: String; public func evaluate(_ value: String) -> Bool { if rule == "required" { return !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }; if rule == "json" { return (try? JSONSerialization.jsonObject(with: Data(value.utf8))) != nil }; return false } }
public struct UiFeedback: Codable { public let feedbackId: String; public let stateId: String; public let label: String; public let feedbackIntent: String; public let accessibility: Accessibility; public var accessibleName: String { accessibility.name } }
public struct UiCollectionField: Codable { public let fieldId: String; public let label: String; public let path: String }
public struct UiCollection: Codable { public let collectionId: String; public let stateId: String; public let label: String; public let accessibility: Accessibility; public let fields: [UiCollectionField]; public var accessibleName: String { accessibility.name } }
public struct UiSemanticReference: Codable, Identifiable { public let semanticKind: String; public let refId: String; public var id: String { semanticKind + ":" + refId } }
public struct UiRegion: Codable, Identifiable { public let regionId: String; public let title: String; public let layoutIntent: String; public let importance: String?; public let elements: [UiSemanticReference]; public var id: String { regionId }; enum CodingKeys: String, CodingKey { case regionId, title, layoutIntent, importance; case elements = "items" } }
public struct UiView: Codable, Identifiable { public let viewId: String; public let title: String?; public let regions: [UiRegion]?; public var id: String { viewId } }
public struct InteractionAuthority: Codable {
  public let startViewId: String; public let views: [UiView]; public let stateBindings: [UiStateBinding]; public let information: [UiInformation]; public let inputs: [UiInput]; public let actions: [UiAction]; public let operations: [UiOperation]; public let validation: [UiValidationRule]; public let feedback: [UiFeedback]; public let collections: [UiCollection]
  public func state(_ id: String) -> UiStateBinding { stateBindings.first { $0.stateId == id }! }
  public func operation(_ id: String) -> UiOperation { operations.first { $0.operationId == id }! }
  public func resolveDefinition(_ reference: UiSemanticReference) -> Any { switch reference.semanticKind { case "information": information.first { $0.informationId == reference.refId }!; case "input": inputs.first { $0.inputId == reference.refId }!; case "action": actions.first { $0.actionId == reference.refId }!; case "feedback": feedback.first { $0.feedbackId == reference.refId }!; default: collections.first { $0.collectionId == reference.refId }! } }
}
public struct PresentationTokens: Codable { public let colors: [String: JsonValue]; public let spacing: [String: JsonValue]; public let typography: [String: JsonValue]; public let shape: [String: JsonValue] }
public struct PresentationIntent: Codable { public let hierarchy: [String: JsonValue]; public let actionEmphasis: [String: JsonValue]; public let surfaces: [String: JsonValue]; public let stateDistinction: [String: JsonValue]; public let focus: String; public let media: String; public let motion: [String: JsonValue]; public let platformAdaptation: String }
public struct AdaptationProfile: Codable { public let compactMaximumWidth: Double; public let wideMinimumWidth: Double; public let contentWidth: String?; public let actionFlow: String?; public let collectionOverflow: String?; public let textScale: String?; public let compactRegionOrder: [String]?; public let standardRegionOrder: [String]?; public let wideRegionOrder: [String]?; public func selectContext(_ width: Double) -> String { width <= compactMaximumWidth ? "compact" : width >= wideMinimumWidth ? "wide" : "standard" } }
public struct PresentationProfile: Codable { public let profileId: String; public let density: String; public let tokens: PresentationTokens; public let intent: PresentationIntent; public let adaptation: AdaptationProfile; public let views: [UiView] }
