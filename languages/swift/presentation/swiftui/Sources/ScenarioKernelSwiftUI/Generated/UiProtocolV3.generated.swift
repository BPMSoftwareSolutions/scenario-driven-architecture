// generated from ui-protocol-binding-model.v1; do not edit
import Foundation
#if canImport(CryptoKit)
import CryptoKit
#endif
public let sdaUiProtocolType = "sda-ui-presentation-ir.v3"
public let sdaUiProtocolSchemaDigest = "sha256:a075cd28d63f51500018549feacca600f2dacb769c06f386c559d9e39b2f8f53"
public enum CapabilityCategory: String, Codable, Sendable { case composition = "COMPOSITION"; case content = "CONTENT"; case interaction = "INTERACTION"; case adaptation = "ADAPTATION"; case accessibility = "ACCESSIBILITY"; case profile = "PROFILE"; case token = "TOKEN" }
public enum EvidenceCapability: String, Codable, Sendable { case accessibility = "ACCESSIBILITY"; case adaptation = "ADAPTATION"; case observation = "OBSERVATION" }
public struct UiCapabilityRequirement: Codable, Sendable { public let capabilityId: String; public let category: CapabilityCategory; public let sourceRefs: [String]; public let evidenceRequirements: [EvidenceCapability] }
public struct UiEmbodimentPlanV1: Codable, Sendable { public let planType: String; public let canonicalDigest: String }
#if canImport(CryptoKit)
public func digestCanonicalJson(_ value: String) -> String { "sha256:" + SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined() }
#endif
