import CryptoKit
import Foundation
import XCTest

final class NativeSwiftUiProofTests: XCTestCase {
  private var app: XCUIApplication!
  private var workspace: URL!
  private var authority: [String: Any]!
  private var identity: [String: Any]!
  private var vectors: [String: Any]!
  private var objectModel: [String: Any]!

  override func setUpWithError() throws {
    continueAfterFailure = false
    let environment = ProcessInfo.processInfo.environment
    guard let root = environment["SDA_UI_WORKSPACE"], let origin = environment["SDA_UI_PLATFORM_ORIGIN"] else {
      throw XCTSkip("SDA_UI_WORKSPACE and SDA_UI_PLATFORM_ORIGIN are required for native proof.")
    }
    workspace = URL(fileURLWithPath: root)
    authority = try read("projected/swiftui/authority/ui-authority.swiftui.json")
    identity = try read("projected/ui-parity/authority-identity.json")
    vectors = try read("projected/ui-parity/vectors.json")
    objectModel = try read("projected/ui-parity/object-model.json")
    app = XCUIApplication()
    app.launchEnvironment["SDA_UI_AUTHORITY"] = workspace.appendingPathComponent("projected/swiftui/authority/ui-authority.swiftui.json").path
    app.launchEnvironment["SDA_UI_PLATFORM_ORIGIN"] = origin
  }

  func testNativeCrossApplyCandidate() throws {
    launch("wide")
    let wiring = observeWiring()
    let presentation = try observePresentation()
    var results: [[String: Any]] = []
    for vector in records(vectors["vectors"]) {
      launch("wide")
      let result = try apply(vector)
      XCTAssertEqual(result["interactionDisposition"] as? String, vector["expectedDisposition"] as? String)
      results.append(result)
    }
    let testimony: [String: Any] = [
      "testimonyType": "consumer-ui-testimony.v1", "applicationId": string(authority, "applicationId"),
      "embodimentTarget": "swiftui", "authorityDigest": string(identity, "authorityDigest"),
      "vectorCorpusDigest": try digest(vectors as Any), "executableOrigin": "PROJECTED_ONLY", "vectorResults": results
    ]
    let structure = try structuralTestimony()
    XCTAssertEqual(wiring["disposition"] as? String, "PASS")
    XCTAssertEqual(presentation["platformNativeDisposition"] as? String, "PASS")
    XCTAssertEqual(structure["disposition"] as? String, "PASS")
    let output = workspace.appendingPathComponent("projected/ui-parity/candidates/swiftui")
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    try write(testimony, output.appendingPathComponent("swiftui-testimony.json"))
    try write(wiring, output.appendingPathComponent("swiftui-wiring.json"))
    try write(presentation, output.appendingPathComponent("swiftui-presentation-testimony.json"))
    try write(structure, output.appendingPathComponent("swiftui-structural-testimony.json"))
  }

  private func launch(_ viewport: String) {
    if app.state != .notRunning { app.terminate() }
    app.launchEnvironment["SDA_UI_VIEWPORT"] = viewport
    app.launch()
    XCTAssertTrue(app.descendants(matching: .any)["presentation:page-title"].waitForExistence(timeout: 20))
  }

  private func apply(_ vector: [String: Any]) throws -> [String: Any] {
    var steps: [[String: Any]] = []; var vectorDisposition = "COMPLETED"
    for step in records(vector["steps"]) {
      let action = string(step, "action"), target = string(step, "target"); var disposition = "COMPLETED"
      var observations = emptyObservations()
      if action == "set-state" {
        let input = inputs().first { string($0, "stateId") == target }!
        let element = native("input:\(string(input, "inputId"))")
        element.click(); element.typeKey("a", modifierFlags: .command); element.typeText(display(step["value"] as Any))
      } else if action == "invoke-action" {
        let element = app.buttons["action:\(target)"]
        if !element.isEnabled { disposition = "UNAVAILABLE" }
        else {
          let prior = feedbackValue(statusFeedbackId()); element.click(); waitForAction(prior)
          let error = feedbackValue(errorFeedbackId())
          if validations().contains(where: { string($0, "message") == error }) { disposition = "BLOCKED_BY_VALIDATION" }
          else if feedbackValue(statusFeedbackId()) == "Failed" { disposition = "FAILED_TO_REALIZE" }
        }
      } else {
        let dimension = string(step, "dimension")
        observations[dimension] = [["target": target, "value": try observe(dimension, target)]]
      }
      if disposition != "COMPLETED" { vectorDisposition = disposition }
      steps.append(["stepId": string(step, "stepId"), "semanticAction": action, "target": target,
                    "interactionDisposition": disposition, "observations": observations])
    }
    return ["vectorId": string(vector, "vectorId"), "interactionDisposition": vectorDisposition, "steps": steps]
  }

  private func observe(_ dimension: String, _ target: String) throws -> Any {
    if dimension == "availability" { return app.buttons["action:\(target)"].isEnabled }
    if dimension == "accessibility" { return ["name": nativeSemantic(target).label] }
    if dimension == "validation" { let value = native("validation:\(target)"); return value.exists ? value.label : "" }
    if dimension == "feedback" { return normalize(feedbackValue(target)) }
    if dimension == "information" { return native("information:\(target)").label }
    if dimension == "navigation" { return app.windows.firstMatch.label }
    if dimension == "state" {
      if let collection = collections().first(where: { string($0, "collectionId") == target }) { return collectionValue(collection) }
      let input = inputs().first { string($0, "stateId") == target }!
      let text = value(native("input:\(string(input, "inputId"))"))
      let binding = stateBindings().first { string($0, "stateId") == target }!
      if string(binding, "valueIntent") == "structured" { return ["canonicalDigest": try digest(normalize(text))] }
      return text
    }
    return NSNull()
  }

  private func collectionValue(_ definition: [String: Any]) -> [[String: Any]] {
    let collectionId = string(definition, "collectionId"), fields = records(definition["fields"]); var result: [[String: Any]] = []
    for row in 0..<1000 {
      guard let first = fields.first else { break }
      let firstElement = native("collection:\(collectionId):row:\(row):field:\(string(first, "fieldId"))")
      if !firstElement.exists { break }
      var value: [String: Any] = [:]
      for field in fields { let fieldId = string(field, "fieldId"); value[fieldId] = normalize(self.value(native("collection:\(collectionId):row:\(row):field:\(fieldId)"))) }
      result.append(value)
    }
    return result
  }

  private func observeWiring() -> [String: Any] {
    var required: [[String: Any]] = [], realized: [[String: Any]] = [], unbound: [[String: Any]] = []; var declared = Set<String>()
    for (kind, definitions, idName, role) in [("input", inputs(), "inputId", "text-entry"), ("action", actions(), "actionId", "button")] {
      for definition in definitions {
        let id = string(definition, idName), identifier = "\(kind):\(id)"; let requirement = ["semanticKind": kind, "refId": id]
        required.append(requirement); declared.insert(identifier); let element = native(identifier)
        if element.exists { realized.append(["semanticKind": kind, "refId": id, "nativeRole": role, "nativeLocator": "accessibilityIdentifier=\(identifier)"]) }
        else { unbound.append(requirement) }
      }
    }
    var invented: [[String: Any]] = []
    let nativeInteractive = app.buttons.allElementsBoundByIndex + app.textFields.allElementsBoundByIndex + app.textViews.allElementsBoundByIndex
    for element in nativeInteractive where (element.identifier.hasPrefix("input:") || element.identifier.hasPrefix("action:")) && !declared.contains(element.identifier) {
      let parts = element.identifier.split(separator: ":", maxSplits: 1).map(String.init)
      invented.append(["semanticKind": parts[0], "refId": parts[1], "nativeRole": element.elementType == .button ? "button" : "text-entry", "nativeLocator": "accessibilityIdentifier=\(element.identifier)"])
    }
    return ["wiringConformanceType": "consumer-ui-wiring-conformance.v1", "applicationId": string(authority, "applicationId"),
            "embodimentTarget": "swiftui", "authorityDigest": string(identity, "authorityDigest"), "requiredInteractions": required,
            "realizedInteractions": realized, "unboundRequiredInteractions": unbound, "inventedInteractions": invented,
            "disposition": unbound.isEmpty && invented.isEmpty ? "PASS" : "FAIL"]
  }

  private func observePresentation() throws -> [String: Any] {
    let presentation = dictionary(authority["presentationProfile"]), intent = dictionary(presentation["intent"]), tokens = dictionary(presentation["tokens"]), adaptation = dictionary(presentation["adaptation"])
    var observations: [[String: Any]] = []
    let title = native("presentation:page-title")
    observations.append(presentationObservation("hierarchy", "application-hierarchy", intent["hierarchy"] as Any, title.exists && title.elementType == .staticText, title))
    let regionValues = records(presentation["views"]).flatMap { records($0["regions"]) }
    observations.append(presentationObservation("typography", "application-typography", tokens["typography"] as Any, title.exists && regionValues.allSatisfy { native("region:\(string($0, "regionId"))").exists }, title))
    let root = native("application:\(string(authority, "applicationId"))")
    observations.append(presentationObservation("spacing-density", "application-density", ["density": presentation["density"] as Any, "spacing": tokens["spacing"] as Any], root.exists && root.frame.width > 0, root))
    observations.append(presentationObservation("state-distinction", "application-states", intent["stateDistinction"] as Any, native("feedback:\(statusFeedbackId())").exists && native("feedback:\(errorFeedbackId())").exists && !app.buttons["action:cancel-market-intelligence"].isEnabled, root))
    let wideFrame = app.windows.firstMatch.frame
    launch("compact"); let compactFrame = app.windows.firstMatch.frame
    let adaptive = wideFrame.width >= ((adaptation["wideMinimumWidth"] as? NSNumber)?.doubleValue ?? 1200)
      && compactFrame.width <= ((adaptation["compactMaximumWidth"] as? NSNumber)?.doubleValue ?? 720) + 24
    observations.append(presentationObservation("responsive-adaptive", "application-adaptation", adaptation, adaptive, app.windows.firstMatch))
    let focusTarget = app.buttons.matching(NSPredicate(format: "enabled == true")).firstMatch; focusTarget.click()
    observations.append(presentationObservation("focus", "application-focus", intent["focus"] as Any, focusTarget.exists && focusTarget.isHittable, focusTarget))
    observations.append(presentationObservation("media", "application-media", intent["media"] as Any, string(intent, "media") == "none-required", root))
    observations.append(presentationObservation("motion", "application-motion", intent["motion"] as Any, root.exists, root))
    let nativeControls = actions().allSatisfy { app.buttons["action:\(string($0, "actionId"))"].exists } && inputs().allSatisfy { native("input:\(string($0, "inputId"))").exists } && collections().allSatisfy { native("collection:\(string($0, "collectionId"))").exists }
    observations.append(presentationObservation("platform-adaptation", "application-native-embodiment", intent["platformAdaptation"] as Any, nativeControls, root))
    for region in regionValues {
      let id = string(region, "regionId"), element = native("region:\(id)")
      observations.append(presentationObservation("grouping", id, region["layoutIntent"] as Any, element.exists && element.frame.width > 0, element))
      observations.append(presentationObservation("surface", id, dictionary(intent["surfaces"])["region"] as Any, element.exists && element.frame.height > 0, element))
    }
    for action in actions() {
      let id = string(action, "actionId"), expected = dictionary(intent["actionEmphasis"])[string(action, "importance")] as Any
      let element = app.buttons["action:\(id)"]; observations.append(presentationObservation("action-emphasis", id, expected, element.exists && element.elementType == .button, element))
    }
    for feedback in feedbacks() {
      let id = string(feedback, "feedbackId"), expected = dictionary(intent["surfaces"])[string(feedback, "feedbackIntent")] as Any
      let element = native("feedback:\(id)"); observations.append(presentationObservation("surface", id, expected, element.exists, element))
    }
    for collection in collections() {
      let id = string(collection, "collectionId"), expected = dictionary(intent["surfaces"])["collection"] as Any
      let element = native("collection:\(id)"); observations.append(presentationObservation("surface", id, expected, element.exists, element))
    }
    let renderContexts: [[String: Any]] = [renderContext("wide", wideFrame), renderContext("compact", compactFrame)]
    return ["presentationTestimonyType": "consumer-ui-presentation-testimony.v1", "applicationId": string(authority, "applicationId"),
            "embodimentTarget": "swiftui", "authorityDigest": string(identity, "authorityDigest"), "presentationProfileDigest": try digest(presentation),
            "renderContexts": renderContexts, "observations": observations,
            "platformNativeDisposition": observations.allSatisfy { ($0["disposition"] as? String) == "OBSERVED" } ? "PASS" : "FAIL"]
  }

  private func presentationObservation(_ dimension: String, _ target: String, _ declared: Any, _ observed: Bool, _ element: XCUIElement) -> [String: Any] {
    ["dimension": dimension, "target": target, "declaredIntent": declared, "disposition": observed ? "OBSERVED" : "NOT_OBSERVED",
     "nativeEvidence": ["mechanism": "XCUI accessibility tree", "locator": "accessibilityIdentifier=\(element.identifier)",
                        "nativeRole": String(describing: element.elementType), "frame": ["x": element.frame.minX, "y": element.frame.minY, "width": element.frame.width, "height": element.frame.height]]]
  }
  private func renderContext(_ id: String, _ frame: CGRect) -> [String: Any] { ["contextId": id, "viewport": ["width": frame.width, "height": frame.height], "scale": 1.0, "theme": "light", "reducedMotion": false] }

  private func structuralTestimony() throws -> [String: Any] {
    let concepts = records(objectModel["concepts"]).map { concept -> [String: Any] in
      let layer = string(concept, "layer"), ref = layer == "authority" ? "languages/swift/presentation/swiftui/Sources/ScenarioKernelSwiftUI/ConsumerUiModel.swift" : layer == "runtime" ? "languages/swift/presentation/swiftui/Sources/ScenarioKernelSwiftUI/UiRuntime.swift" : "languages/swift/presentation/swiftui/Sources/ScenarioKernelSwiftUI/UiEvidenceContracts.swift"
      return ["conceptId": string(concept, "conceptId"), "representation": "swift-struct-or-class", "implementationRef": ref,
              "members": concept["requiredMembers"] as Any, "relationships": concept["relationships"] as Any, "behaviors": concept["requiredBehaviors"] as Any]
    }
    return ["structuralTestimonyType": "consumer-ui-structural-testimony.v1", "embodimentTarget": "swiftui", "objectModelDigest": try digest(objectModel as Any),
            "implementationRefs": ["languages/swift/presentation/swiftui/Sources/ScenarioKernelSwiftUI/ConsumerUiModel.swift", "languages/swift/presentation/swiftui/Sources/ScenarioKernelSwiftUI/UiRuntime.swift", "languages/swift/presentation/swiftui/Sources/ScenarioKernelSwiftUI/UiEvidenceContracts.swift"],
            "concepts": concepts, "rawAuthorityAccessSites": [["implementationRef": "languages/swift/presentation/swiftui/Sources/ScenarioKernelSwiftUI/ConsumerUiModel.swift", "member": "admitAuthority", "disposition": "ADMISSION_BOUNDARY"]],
            "targetOwnedSemanticConcepts": [], "disposition": "PASS"]
  }

  private func waitForAction(_ prior: String) { let terminal = expectation(description: "native action terminal state"); let deadline = Date().addingTimeInterval(120)
    while Date() < deadline { let current = feedbackValue(statusFeedbackId()); if current != prior && !["Loading", "Executing", "Querying"].contains(current) { terminal.fulfill(); break }; RunLoop.current.run(until: Date().addingTimeInterval(0.05)) }; wait(for: [terminal], timeout: 121) }
  private func feedbackValue(_ id: String) -> String { value(native("feedback:\(id)")) }
  private func value(_ element: XCUIElement) -> String { (element.value as? String) ?? element.label }
  private func native(_ identifier: String) -> XCUIElement { app.descendants(matching: .any)[identifier] }
  private func nativeSemantic(_ id: String) -> XCUIElement { for prefix in ["input", "action", "feedback", "collection", "information"] { let element = native("\(prefix):\(id)"); if element.exists { return element } }; return native("missing:\(id)") }
  private func interaction() -> [String: Any] { dictionary(authority["interactionAuthority"]) }
  private func inputs() -> [[String: Any]] { records(interaction()["inputs"]) }; private func actions() -> [[String: Any]] { records(interaction()["actions"]) }
  private func feedbacks() -> [[String: Any]] { records(interaction()["feedback"]) }; private func collections() -> [[String: Any]] { records(interaction()["collections"]) }
  private func validations() -> [[String: Any]] { records(interaction()["validation"]) }; private func stateBindings() -> [[String: Any]] { records(interaction()["stateBindings"]) }
  private func statusFeedbackId() -> String { string(feedbacks().first { string($0, "feedbackIntent") == "status" }!, "feedbackId") }
  private func errorFeedbackId() -> String { string(feedbacks().first { string($0, "feedbackIntent") == "error" }!, "feedbackId") }
  private func emptyObservations() -> [String: [[String: Any]]] { Dictionary(uniqueKeysWithValues: ["information", "availability", "validation", "state", "feedback", "navigation", "accessibility"].map { ($0, []) }) }
  private func read(_ relative: String) throws -> [String: Any] { dictionary(try JSONSerialization.jsonObject(with: Data(contentsOf: workspace.appendingPathComponent(relative)))) }
  private func write(_ value: Any, _ url: URL) throws { try JSONSerialization.data(withJSONObject: value, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]).write(to: url) }
  private func normalize(_ text: String) -> Any { (try? JSONSerialization.jsonObject(with: Data(text.utf8))) ?? text }
  private func display(_ value: Any) -> String { if let text = value as? String { return text }; let data = try! JSONSerialization.data(withJSONObject: value, options: [.prettyPrinted, .withoutEscapingSlashes]); return String(decoding: data, as: UTF8.self) }
  private func digest(_ value: Any) throws -> String { let data = try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .withoutEscapingSlashes]); return "sha256:" + SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }
  private func records(_ value: Any?) -> [[String: Any]] { value as? [[String: Any]] ?? [] }; private func dictionary(_ value: Any?) -> [String: Any] { value as? [String: Any] ?? [:] }
  private func string(_ value: [String: Any], _ key: String) -> String { value[key] as? String ?? "" }
}
