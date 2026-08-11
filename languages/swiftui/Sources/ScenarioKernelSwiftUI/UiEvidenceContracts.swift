import Foundation

// Canonical evidence vocabulary. These Codable values become testimony only when XCTest observes a running native app.
public struct UiVector: Codable { public let vectorId: String; public let purpose: String; public let expectedDisposition: String; public let steps: [UiVectorStep] }
public struct UiVectorStep: Codable { public let stepId: String; public let action: String; public let target: String; public let value: JsonValue?; public let dimension: String? }
public struct UiVectorResult: Codable { public let vectorId: String; public let interactionDisposition: String; public let steps: [UiStepTestimony] }
public struct UiStepTestimony: Codable { public let stepId: String; public let semanticAction: String; public let target: String; public let interactionDisposition: String; public let observations: UiObservations }
public struct UiObservations: Codable { public let information: [UiObservation]; public let availability: [UiObservation]; public let validation: [UiObservation]; public let state: [UiObservation]; public let feedback: [UiObservation]; public let navigation: [UiObservation]; public let accessibility: [UiObservation] }
public struct UiTestimony: Codable { public let applicationId: String; public let embodimentTarget: String; public let authorityDigest: String; public let vectorCorpusDigest: String; public let executableOrigin: String; public let vectorResults: [UiVectorResult] }
public struct UiObservation: Codable { public let target: String; public let value: JsonValue }
public struct UiWiringEvidence: Codable { public let applicationId: String; public let embodimentTarget: String; public let authorityDigest: String; public let requiredInteractions: [UiRequiredInteraction]; public let realizedInteractions: [UiNativeRealization]; public let unboundRequiredInteractions: [UiRequiredInteraction]; public let inventedInteractions: [UiNativeRealization]; public let disposition: String }
public struct UiRequiredInteraction: Codable { public let semanticKind: String; public let refId: String }
public struct UiNativeRealization: Codable { public let semanticKind: String; public let refId: String; public let nativeRole: String; public let nativeLocator: String }
public struct UiPresentationTestimony: Codable { public let applicationId: String; public let embodimentTarget: String; public let authorityDigest: String; public let presentationProfileDigest: String; public let renderContexts: [UiRenderContext]; public let observations: [UiPresentationObservation]; public let platformNativeDisposition: String }
public struct UiPresentationObservation: Codable { public let dimension: String; public let target: String; public let declaredIntent: JsonValue; public let disposition: String; public let nativeEvidence: [String: JsonValue] }
public struct UiRenderContext: Codable { public let contextId: String; public let viewport: UiViewport; public let scale: Double; public let theme: String; public let reducedMotion: Bool; public let screenshotDigest: String? }
public struct UiViewport: Codable { public let width: Double; public let height: Double }
public struct UiParityEvidence: Codable { public let applicationId: String; public let targets: [String]; public let authorityDigest: String; public let objectModelDigest: String; public let vectorCorpusDigest: String; public let experienceCoverageDigest: String; public let presentationProfileDigest: String; public let gates: [String: UiParityGate]; public let crossApplyDisposition: String; public let experienceParity: String }
public struct UiParityGate: Codable { public let disposition: String; public let findings: [String] }
