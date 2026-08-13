import {
  applyUiEmbodimentPlan,
  observeUiEmbodimentProjection
} from "../../../runtimes/browser/runtime/ui-embodiment-plan-v1.mjs";

const NATIVE_ROLES = Object.freeze({
  INFORMATION: "p",
  ACTION: "button",
  INPUT: "input",
  NAVIGATION: "a",
  FEEDBACK: "output",
  REGION: "section"
});

const adapter = Object.freeze({
  targetKind: "react-web",
  constructionApi: "React.createElement",
  nativeRoleFor: (semanticKind) => NATIVE_ROLES[semanticKind],
  containerRoleFor: () => "div"
});

export function applyReactUiEmbodimentPlan(plan) {
  return applyUiEmbodimentPlan(plan, adapter);
}

function elementProperties(element, dispatch) {
  const properties = { key: element.semanticElementRef, "data-semantic-ref": element.semanticElementRef };
  if (element.nativeRole === "button") properties.type = "button";
  if (element.accessibilityObligations.some((item) => item.obligationKind === "LIVE_FEEDBACK")) {
    properties["aria-live"] = "polite";
  }
  for (const binding of element.eventBindings) {
    if (binding.trigger === "ACTIVATE") properties.onClick = () => dispatch(binding.semanticEventRef);
    if (binding.trigger === "CHANGE") properties.onChange = () => dispatch(binding.semanticEventRef);
    if (binding.trigger === "COMMIT") properties.onSubmit = () => dispatch(binding.semanticEventRef);
    if (binding.trigger === "NAVIGATE") properties.onClick = () => dispatch(binding.semanticEventRef);
    if (binding.trigger === "DISMISS") properties.onClick = () => dispatch(binding.semanticEventRef);
  }
  return properties;
}

export function materializeReactUiEmbodiment(plan, React, options = {}) {
  if (typeof React?.createElement !== "function") throw new Error("REACT_CONSTRUCTION_API_REQUIRED");
  const projection = applyReactUiEmbodimentPlan(plan);
  const readModel = options.readModel ?? {};
  const dispatch = options.dispatch ?? (() => undefined);
  const elements = new Map(projection.elements.map((element) => [element.semanticElementRef, element]));
  const nodes = new Map(projection.nodes.map((node) => [node.nodeRef, node]));
  const realizeElement = (elementRef) => {
    const element = elements.get(elementRef);
    const content = element.content === null ? null : element.content.kind === "LITERAL"
      ? element.content.value
      : readModel[element.content.value] ?? null;
    return React.createElement(element.nativeRole, elementProperties(element, dispatch), content);
  };
  const realizeNode = (nodeRef) => {
    const node = nodes.get(nodeRef);
    const children = [
      ...node.semanticElementRefs.map(realizeElement),
      ...node.childNodeRefs.map(realizeNode)
    ];
    return React.createElement(node.nativeRole, { key: node.nodeRef, "data-node-ref": node.nodeRef }, ...children);
  };
  return Object.freeze({ projection, roots: projection.rootNodeRefs.map(realizeNode) });
}

export function observeReactUiEmbodiment(projection) {
  return observeUiEmbodimentProjection(projection);
}
