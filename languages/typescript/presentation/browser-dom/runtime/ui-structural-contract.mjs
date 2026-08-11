// Executable target mapping from canonical concepts to language-native HTML/JavaScript representations.
const refs = Object.freeze({
  authority: "languages/typescript/runtimes/browser/runtime/consumer-ui-semantic-model.mjs",
  state: "languages/typescript/runtimes/browser/runtime/ui-state-store.mjs",
  execution: "languages/typescript/runtimes/browser/runtime/ui-operation-executor.mjs",
  collections: "languages/typescript/runtimes/browser/runtime/ui-collection-projector.mjs",
  view: "languages/typescript/presentation/browser-dom/runtime/authority-backed-dom-application.mjs",
  evidence: "languages/typescript/presentation/browser-dom/conformance/browser-vector-driver.mjs",
  parity: "tools/src/ui-parity/model/ui-parity.ts"
});

const implementations = Object.freeze({
  ConsumerUiApplication: ["frozen-object", refs.authority], ExperienceAuthority: ["frozen-object", refs.authority],
  ExperienceCondition: ["frozen-object", refs.authority],
  InteractionAuthority: ["frozen-object+indexes", refs.authority], UiStateBinding: ["frozen-object", refs.authority],
  UiInformation: ["frozen-object", refs.authority], UiInput: ["frozen-object", refs.authority], UiAction: ["frozen-object", refs.authority],
  ActionAvailability: ["frozen-object+function", refs.authority], UiOperation: ["discriminated-frozen-object", refs.authority],
  UiQueryParameterBinding: ["frozen-object", refs.authority],
  UiValidationRule: ["frozen-object+function", refs.authority], UiFeedback: ["frozen-object", refs.authority],
  UiCollection: ["frozen-object", refs.authority], UiCollectionField: ["frozen-object", refs.authority],
  PresentationProfile: ["frozen-object", refs.authority], PresentationTokens: ["frozen-object", refs.authority],
  PresentationIntent: ["frozen-object", refs.authority], AdaptationProfile: ["frozen-object+function", refs.authority],
  UiView: ["frozen-object", refs.authority], UiRegion: ["frozen-object", refs.authority], UiSemanticReference: ["frozen-object", refs.authority],
  UiStateStore: ["closure-backed-object", refs.state], UiActionDispatcher: ["closure-backed-object", refs.execution],
  UiOperationExecutor: ["closure-backed-object", refs.execution], UiCollectionProjector: ["closure-backed-object", refs.collections],
  UiVector: ["schema-admitted-record", refs.evidence], UiVectorStep: ["schema-admitted-record", refs.evidence],
  UiVectorResult: ["schema-admitted-record", refs.evidence], UiStepTestimony: ["schema-admitted-record", refs.evidence],
  UiObservations: ["schema-admitted-record", refs.evidence], UiTestimony: ["schema-admitted-record", refs.evidence],
  UiObservation: ["schema-admitted-record", refs.evidence], UiWiringEvidence: ["schema-admitted-record", refs.evidence],
  UiRequiredInteraction: ["schema-admitted-record", refs.evidence], UiNativeRealization: ["schema-admitted-record", refs.evidence],
  UiPresentationTestimony: ["schema-admitted-record", refs.evidence], UiPresentationObservation: ["schema-admitted-record", refs.evidence],
  UiRenderContext: ["schema-admitted-record", refs.evidence], UiViewport: ["schema-admitted-record", refs.evidence],
  UiParityEvidence: ["typescript-readonly-interface", refs.parity],
  UiParityGate: ["typescript-readonly-interface", refs.parity]
});

export function emitHtmlStructuralTestimony(objectModel, objectModelDigest) {
  const missing = objectModel.concepts.filter((concept) => !implementations[concept.conceptId]).map((concept) => concept.conceptId);
  const concepts = objectModel.concepts.filter((concept) => implementations[concept.conceptId]).map((concept) => {
    const [representation, implementationRef] = implementations[concept.conceptId];
    return {
      conceptId: concept.conceptId, representation, implementationRef,
      members: [...concept.requiredMembers], relationships: concept.relationships.map((relationship) => ({ ...relationship })),
      behaviors: [...concept.requiredBehaviors]
    };
  });
  return {
    structuralTestimonyType: "consumer-ui-structural-testimony.v1", embodimentTarget: "html", objectModelDigest,
    implementationRefs: [...new Set(Object.values(refs))], concepts,
    rawAuthorityAccessSites: [
      { implementationRef: refs.authority, member: "loadConsumerUiApplication", disposition: "ADMISSION_BOUNDARY" },
      { implementationRef: refs.authority, member: "admitConsumerUiApplication", disposition: "ADMISSION_BOUNDARY" },
      { implementationRef: refs.evidence, member: "runHtmlUiVectors", disposition: "ADMISSION_BOUNDARY" }
    ],
    targetOwnedSemanticConcepts: [], disposition: missing.length === 0 ? "PASS" : "FAIL"
  };
}


