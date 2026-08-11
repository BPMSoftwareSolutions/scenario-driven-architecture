// GENERIC ADMITTED UI PLATFORM CAPABILITY: sda-html-ui.v1
import { atPath, displayValue, loadConsumerUiApplication } from "/__sda/browser/consumer-ui-semantic-model.mjs";
import { createInitialUiState, createUiStateStore } from "/__sda/browser/ui-state-store.mjs";
import { createUiActionDispatcher, createUiOperationExecutor } from "/__sda/browser/ui-operation-executor.mjs";
import { createUiCollectionProjector } from "/__sda/browser/ui-collection-projector.mjs";

function records(value) { return Array.isArray(value) ? value : []; }

function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === false) continue;
    if (name === "className") node.className = value;
    else if (name === "style") for (const [property, propertyValue] of Object.entries(value)) node.style.setProperty(property, String(propertyValue));
    else if (name.startsWith("on")) node.addEventListener(name.slice(2).toLowerCase(), value);
    else if (name === "disabled") node.disabled = Boolean(value);
    else node.setAttribute(name, String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function presentationStyle(presentation) {
  const { colors, spacing, typography, shape } = presentation.tokens;
  return {
    "--sda-color-page": colors.pageSurface, "--sda-color-content": colors.contentSurface,
    "--sda-color-supporting": colors.supportingSurface, "--sda-color-border": colors.border,
    "--sda-color-text": colors.textPrimary, "--sda-color-text-supporting": colors.textSupporting,
    "--sda-color-primary": colors.primaryAction, "--sda-color-primary-content": colors.primaryActionContent,
    "--sda-color-secondary": colors.secondaryAction, "--sda-color-secondary-content": colors.secondaryActionContent,
    "--sda-color-destructive": colors.destructiveAction, "--sda-color-destructive-content": colors.destructiveActionContent,
    "--sda-color-status-surface": colors.statusSurface, "--sda-color-status-accent": colors.statusAccent,
    "--sda-color-error-surface": colors.errorSurface, "--sda-color-error-accent": colors.errorAccent,
    "--sda-color-focus": colors.focus,
    "--sda-space-xs": `${spacing.xs}px`, "--sda-space-sm": `${spacing.sm}px`, "--sda-space-md": `${spacing.md}px`,
    "--sda-space-lg": `${spacing.lg}px`, "--sda-space-xl": `${spacing.xl}px`,
    "--sda-type-display": `${typography.display.size}px`, "--sda-type-section": `${typography.section.size}px`,
    "--sda-type-body": `${typography.body.size}px`, "--sda-type-label": `${typography.label.size}px`,
    "--sda-type-supporting": `${typography.supporting.size}px`,
    "--sda-weight-display": typography.display.weight === "strong" ? 750 : typography.display.weight === "medium" ? 600 : 400,
    "--sda-weight-section": typography.section.weight === "strong" ? 700 : typography.section.weight === "medium" ? 600 : 400,
    "--sda-weight-label": typography.label.weight === "strong" ? 650 : typography.label.weight === "medium" ? 600 : 400,
    "--sda-radius-control": `${shape.controlRadius}px`, "--sda-radius-panel": `${shape.panelRadius}px`
  };
}

export default async function mountAuthorityDomApplication(rootId, authorityUrl) {
  const rootElement = document.getElementById(rootId);
  if (!rootElement) throw new Error(`Projected HTML root '${rootId}' does not exist.`);
  const application = await loadConsumerUiApplication(authorityUrl);
  const interaction = application.interaction;
  const presentation = application.presentation;
  const activeRequest = { current: null };
  let model = createInitialUiState(interaction);

  const updateModel = (updater) => { model = updater(model); render(); };

  function semanticItem(reference, state, dispatcher, collectionProjector) {
    const item = interaction.resolveDefinition(reference);
    const common = { "data-sda-kind": reference.semanticKind, "data-sda-id": reference.refId };
    if (reference.semanticKind === "information") return element("p", {
      ...common, className: `sda-information sda-${item.importance}`, "aria-label": item.accessibleName,
      "data-sda-hierarchy": "supporting", "data-sda-typography": "supporting"
    }, item.content);
    if (reference.semanticKind === "input") {
      const attributes = {
        "data-sda-kind": "input", "data-sda-id": item.inputId, "data-sda-state-id": item.stateId,
        "data-sda-focus": presentation.intent.focus, "aria-label": item.accessibleName
      };
      const control = element(item.inputIntent === "structured-text" ? "textarea" : "input", attributes);
      if (control instanceof HTMLTextAreaElement) control.rows = 10;
      else control.type = "text";
      control.value = model.inputs[item.stateId] ?? "";
      control.addEventListener("input", (event) => state.updateInput(item.stateId, event.target.value));
      const validation = records(interaction.validation).filter((candidate) => candidate.stateId === item.stateId && model.validation[candidate.validationId]);
      return element("div", { ...common, className: "sda-field", "data-sda-surface": presentation.intent.surfaces.control,
        "data-sda-focus": presentation.intent.focus },
      element("label", { "data-sda-hierarchy": presentation.intent.hierarchy.itemLabel, "data-sda-typography": "label" }, item.label), control,
      ...validation.map((entry) => element("div", { role: "alert", "data-sda-kind": "validation", "data-sda-id": entry.validationId,
        "data-sda-state-id": entry.stateId, className: "sda-validation" }, entry.message)));
    }
    if (reference.semanticKind === "action") return element("button", {
      ...common, type: "button", className: `sda-action sda-${item.importance}`,
      "data-sda-action-emphasis": presentation.intent.actionEmphasis[item.importance],
      "data-sda-state-disabled": presentation.intent.stateDistinction.disabled, "data-sda-focus": presentation.intent.focus,
      "aria-label": item.accessibleName, disabled: !dispatcher.isAvailable(item), onClick: () => { void dispatcher.dispatch(item); }
    }, item.label);
    if (reference.semanticKind === "collection") {
      const rows = collectionProjector.project(item);
      const heading = element("h3", { "data-sda-hierarchy": presentation.intent.hierarchy.itemLabel,
        "data-sda-typography": "label" }, item.label);
      const tableHead = element("thead", {}, element("tr", {}, ...records(item.fields).map((field) =>
        element("th", { scope: "col", "data-sda-field-id": field.fieldId }, field.label))));
      const tableBody = element("tbody", {}, ...rows.map((row, index) => element("tr", { "data-sda-row": String(index) },
        ...records(item.fields).map((field) => element("td", { "data-sda-field-id": field.fieldId }, displayValue(atPath(row, field.path)))))));
      return element("section", { ...common, "data-sda-state-id": item.stateId, "aria-label": item.accessibleName,
        className: "sda-collection", "data-sda-surface": presentation.intent.surfaces.collection,
        "data-sda-adaptation": presentation.adaptation.collectionOverflow },
        heading, element("table", {}, tableHead, tableBody));
    }
    const binding = interaction.stateBindingIndex.get(item.stateId);
    const value = state.resolve(binding);
    const live = item.live && item.live !== "off" ? item.live : undefined;
    const role = item.feedbackIntent === "error" ? "alert" : item.feedbackIntent === "status" ? "status" : undefined;
    const stateDistinction = item.feedbackIntent === "status" ? presentation.intent.stateDistinction.status
      : item.feedbackIntent === "error" ? presentation.intent.stateDistinction.error : undefined;
    return element("section", { ...common, "data-sda-state-id": item.stateId, "aria-label": item.accessibleName,
      "aria-live": live, role, className: `sda-feedback sda-${item.feedbackIntent}`,
      "data-sda-surface": presentation.intent.surfaces[item.feedbackIntent], "data-sda-state-distinction": stateDistinction },
    element("h3", { "data-sda-hierarchy": presentation.intent.hierarchy.itemLabel, "data-sda-typography": "label" }, item.label),
    element(item.feedbackIntent === "status" ? "output" : "pre", {}, displayValue(value)));
  }

  function render() {
    const state = createUiStateStore(interaction, model, updateModel);
    const executor = createUiOperationExecutor({ interaction, state, updateModel, activeRequest });
    const dispatcher = createUiActionDispatcher(interaction, state, executor);
    const collectionProjector = createUiCollectionProjector(interaction, state);
    const view = presentation.viewIndex.get(interaction.startViewId);
    if (!view) throw new Error(`UI authority has no view '${interaction.startViewId}'.`);
    const viewport = presentation.adaptation.selectContext(globalThis.innerWidth);
    const regionNodes = records(view.regions).map((region) => {
      const items = [];
      let actions = [];
      const flush = () => {
        if (actions.length === 0) return;
        items.push(element("div", { className: "sda-action-group", "data-sda-adaptation": presentation.adaptation.actionFlow },
          ...actions.map((reference) => semanticItem(reference, state, dispatcher, collectionProjector))));
        actions = [];
      };
      for (const reference of records(region.elements)) {
        if (reference.semanticKind === "action") actions.push(reference);
        else { flush(); items.push(semanticItem(reference, state, dispatcher, collectionProjector)); }
      }
      flush();
      return element("section", { className: `sda-region sda-layout-${region.layoutIntent}`, "data-sda-region-id": region.regionId,
        "data-sda-grouping": region.layoutIntent, "data-sda-surface": presentation.intent.surfaces.region },
      element("h2", { "data-sda-hierarchy": presentation.intent.hierarchy.regionTitle, "data-sda-typography": "section" }, region.title),
      element("div", { className: "sda-region-content" }, ...items));
    });
    const applicationNode = element("div", {
      className: `sda-application sda-density-${presentation.density}`, style: presentationStyle(presentation),
      "data-sda-ready": "true", "data-sda-view-id": view.viewId, "data-sda-busy": String(model.busy),
      "data-sda-application-id": application.applicationId, "data-sda-viewport-profile": viewport,
      "data-sda-spacing-density": presentation.density, "data-sda-platform-adaptation": presentation.intent.platformAdaptation,
      "data-sda-motion": presentation.intent.motion.stateChange,
      "data-sda-reduced-motion": presentation.intent.motion.reducedMotionBehavior, "data-sda-media": presentation.intent.media
    }, element("header", {},
      element("h1", { "data-sda-presentation-id": "page-title", "data-sda-hierarchy": presentation.intent.hierarchy.pageTitle,
        "data-sda-typography": "display" }, application.title),
      element("p", { className: "sda-experience-promise" }, application.experience.promise)), ...regionNodes);
    rootElement.replaceChildren(applicationNode);
  }

  globalThis.addEventListener("resize", render);
  render();
}
