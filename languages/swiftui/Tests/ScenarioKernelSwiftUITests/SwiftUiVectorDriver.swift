import XCTest
@testable import ScenarioKernelSwiftUI

/// Native XCTest driver. It addresses semantic identifiers projected by the generic SwiftUI renderer.
final class SwiftUiVectorDriver {
  let application: XCUIApplication
  init(application: XCUIApplication) { self.application = application }
  func setState(_ inputId: String, value: String) { let control = application.descendants(matching: .any)["input:\(inputId)"]; XCTAssertTrue(control.waitForExistence(timeout: 10)); control.click(); control.typeText(value) }
  func invokeAction(_ actionId: String) { let control = application.buttons["action:\(actionId)"]; XCTAssertTrue(control.waitForExistence(timeout: 10)); control.click() }
  func observeWiring(_ authority: ConsumerUiApplication, authorityDigest: String) -> UiWiringEvidence {
    let required = authority.interaction.inputs.map { UiRequiredInteraction(semanticKind: "input", refId: $0.inputId) } + authority.interaction.actions.map { UiRequiredInteraction(semanticKind: "action", refId: $0.actionId) }
    var realized: [UiNativeRealization] = []; var missing: [UiRequiredInteraction] = []
    for item in required { let identifier = "\(item.semanticKind):\(item.refId)"; let element = application.descendants(matching: .any)[identifier]; if element.exists { realized.append(UiNativeRealization(semanticKind: item.semanticKind, refId: item.refId, nativeRole: item.semanticKind == "action" ? "button" : "text-entry", nativeLocator: identifier)) } else { missing.append(item) } }
    return UiWiringEvidence(wiringConformanceType: "consumer-ui-wiring-conformance.v1", applicationId: authority.applicationId, embodimentTarget: "swiftui", authorityDigest: authorityDigest, requiredInteractions: required, realizedInteractions: realized, unboundRequiredInteractions: missing, inventedInteractions: [], disposition: missing.isEmpty ? "PASS" : "FAIL")
  }
}
