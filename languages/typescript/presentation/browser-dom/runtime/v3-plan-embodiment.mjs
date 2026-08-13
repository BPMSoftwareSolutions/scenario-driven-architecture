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
  targetKind: "browser-dom-web",
  constructionApi: "document.createElement",
  nativeRoleFor: (semanticKind) => NATIVE_ROLES[semanticKind],
  containerRoleFor: () => "div"
});

export function applyBrowserDomUiEmbodimentPlan(plan) {
  return applyUiEmbodimentPlan(plan, adapter);
}

const EVENT_TYPES = Object.freeze({
  ACTIVATE: "click",
  CHANGE: "change",
  COMMIT: "submit",
  NAVIGATE: "click",
  DISMISS: "click"
});

export function materializeBrowserDomUiEmbodiment(plan, document, options = {}) {
  if (typeof document?.createElement !== "function") throw new Error("DOM_CONSTRUCTION_API_REQUIRED");
  const projection = applyBrowserDomUiEmbodimentPlan(plan);
  const readModel = options.readModel ?? {};
  const dispatch = options.dispatch ?? (() => undefined);
  const elements = new Map(projection.elements.map((element) => [element.semanticElementRef, element]));
  const nodes = new Map(projection.nodes.map((node) => [node.nodeRef, node]));
  const realizeElement = (elementRef) => {
    const element = elements.get(elementRef);
    const nativeElement = document.createElement(element.nativeRole);
    nativeElement.setAttribute("data-semantic-ref", element.semanticElementRef);
    if (element.nativeRole === "button") nativeElement.setAttribute("type", "button");
    if (element.accessibilityObligations.some((item) => item.obligationKind === "LIVE_FEEDBACK")) {
      nativeElement.setAttribute("aria-live", "polite");
    }
    if (element.content !== null) {
      const value = element.content.kind === "LITERAL" ? element.content.value : readModel[element.content.value];
      if (value !== undefined && value !== null) nativeElement.textContent = String(value);
    }
    for (const binding of element.eventBindings) {
      nativeElement.addEventListener(EVENT_TYPES[binding.trigger], () => dispatch(binding.semanticEventRef));
    }
    return nativeElement;
  };
  const realizeNode = (nodeRef) => {
    const node = nodes.get(nodeRef);
    const nativeNode = document.createElement(node.nativeRole);
    nativeNode.setAttribute("data-node-ref", node.nodeRef);
    for (const elementRef of node.semanticElementRefs) nativeNode.append(realizeElement(elementRef));
    for (const childNodeRef of node.childNodeRefs) nativeNode.append(realizeNode(childNodeRef));
    return nativeNode;
  };
  return Object.freeze({ projection, roots: projection.rootNodeRefs.map(realizeNode) });
}

export function observeBrowserDomUiEmbodiment(projection) {
  return observeUiEmbodimentProjection(projection);
}
