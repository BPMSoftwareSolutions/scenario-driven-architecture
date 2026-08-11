import Foundation
import SwiftUI

@MainActor public final class UiStateStore: ObservableObject {
  @Published public var inputs: [String: String] = [:]; @Published public var busy = false
  @Published public var status = "Ready"; @Published public var error = ""; @Published public var result: JsonValue = .null
  @Published public var queryResult: JsonValue = .null; @Published public var outcome: JsonValue = .null
  @Published public var validation: [String: UiValidationRule] = [:]
  public init(_ interaction: InteractionAuthority) { interaction.stateBindings.filter { $0.source == "user-input" }.forEach { inputs[$0.stateId] = $0.initialValue?.display ?? "" } }
  public func resolve(_ binding: UiStateBinding) -> JsonValue { switch binding.source { case "user-input": .string(inputs[binding.stateId] ?? ""); case "execution-busy": .bool(busy); case "execution-status": .string(status); case "execution-error": .string(error); case "execution-result": result; case "query-result": queryResult; case "outcome": outcome.atPath(binding.path); default: .null } }
  public func updateInput(_ stateId: String, _ value: String) { inputs[stateId] = value; validation = validation.filter { $0.value.stateId != stateId } }
}

public protocol UiPlatformGateway { func fixture(_ id: String) async throws -> JsonValue; func execute(_ input: JsonValue) async throws -> JsonValue; func query(_ outcome: JsonValue, _ queryId: String, _ parameters: [String: String]) async throws -> JsonValue }
public struct HttpUiPlatformGateway: UiPlatformGateway {
  public let origin: URL; public init(origin: URL) { self.origin = origin }
  public func fixture(_ id: String) async throws -> JsonValue { try await request("/__sda/api/fixture?fixtureId=\(id)", nil) }
  public func execute(_ input: JsonValue) async throws -> JsonValue { try await request("/__sda/api/execute", .object(["input": input])) }
  public func query(_ outcome: JsonValue, _ queryId: String, _ parameters: [String: String]) async throws -> JsonValue { try await request("/__sda/api/query", .object(["profile": outcome, "queryId": .string(queryId), "params": .object(parameters.mapValues(JsonValue.string))])) }
  private func request(_ path: String, _ body: JsonValue?) async throws -> JsonValue { var request = URLRequest(url: URL(string: path, relativeTo: origin)!); if let body { request.httpMethod = "POST"; request.setValue("application/json", forHTTPHeaderField: "content-type"); request.httpBody = try JSONEncoder().encode(body) }; let (data, response) = try await URLSession.shared.data(for: request); guard (response as? HTTPURLResponse)?.statusCode ?? 500 < 400 else { throw URLError(.badServerResponse) }; return try JSONDecoder().decode(JsonValue.self, from: data) }
}

@MainActor public final class UiOperationExecutor {
  public let bindingPath = "/__sda/api"; public let state: UiStateStore; public let interaction: InteractionAuthority; private let gateway: UiPlatformGateway
  public init(interaction: InteractionAuthority, state: UiStateStore, gateway: UiPlatformGateway) { self.interaction = interaction; self.state = state; self.gateway = gateway }
  public func execute(_ operation: UiOperation) async { do { switch operation.kind { case "cancel": state.busy = false; state.status = "Cancelled"; case "load-fixture": begin("Loading"); let value = try await gateway.fixture(operation.fixtureId!); state.inputs[operation.targetStateId!] = value.atPath("input").display; complete("Loaded \(operation.fixtureId!)"); case "execute-capability": let input = state.inputs[operation.inputStateId!] ?? ""; if let failure = interaction.validation.first(where: { $0.stateId == operation.inputStateId && !$0.evaluate(input) }) { state.status = "Failed"; state.error = failure.message; state.validation[failure.validationId] = failure; return }; begin("Executing"); let value = try await gateway.execute(try JSONDecoder().decode(JsonValue.self, from: Data(input.utf8))); state.result = value; state.outcome = value.atPath("outcome"); complete(value.atPath("disposition").display); case "execute-query": guard state.outcome != .null else { state.status = "Failed"; state.error = "A capability outcome is required before a query can execute."; return }; begin("Querying"); let parameters = Dictionary(uniqueKeysWithValues: (operation.parameterBindings ?? []).map { ($0.parameter, state.inputs[$0.stateId] ?? "") }); state.queryResult = try await gateway.query(state.outcome, operation.queryId!, parameters); complete("Query completed"); default: throw URLError(.unsupportedURL) } } catch { state.busy = false; state.status = "Failed"; state.error = error.localizedDescription } }
  private func begin(_ value: String) { state.busy = true; state.status = value; state.error = ""; state.validation = [:] }
  private func complete(_ terminalStatus: String) { state.busy = false; state.status = terminalStatus }
}

@MainActor public final class UiActionDispatcher {
  public let interaction: InteractionAuthority; public let state: UiStateStore; public let executor: UiOperationExecutor
  public init(interaction: InteractionAuthority, state: UiStateStore, executor: UiOperationExecutor) { self.interaction = interaction; self.state = state; self.executor = executor }
  public func isAvailable(_ action: UiAction) -> Bool { action.isAvailable(state, interaction: interaction) }
  public func dispatch(_ action: UiAction) async { if isAvailable(action) { await executor.execute(interaction.operation(action.operationId)) } }
}

@MainActor public final class UiCollectionProjector {
  public let definitions: [UiCollection]; public let stateBindings: [UiStateBinding]; public var collections: [String: [JsonValue]] = [:]; private let interaction: InteractionAuthority; private let state: UiStateStore
  public init(interaction: InteractionAuthority, state: UiStateStore) { self.interaction = interaction; self.state = state; definitions = interaction.collections; stateBindings = interaction.stateBindings }
  public func project(_ definition: UiCollection) -> [JsonValue] { let value = state.resolve(interaction.state(definition.stateId)); let rows = if case .array(let values) = value { values } else { [] }; collections[definition.collectionId] = rows; return rows }
}
