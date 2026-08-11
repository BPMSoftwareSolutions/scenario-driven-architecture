// GENERIC ADMITTED UI PLATFORM CAPABILITY: sda-react-ui.v1
import { atPath, displayValue, loadConsumerUiApplication } from "/__sda/browser/consumer-ui-semantic-model.mjs";
import { createInitialUiState, createUiStateStore } from "/__sda/browser/ui-state-store.mjs";
import { createUiActionDispatcher, createUiOperationExecutor } from "/__sda/browser/ui-operation-executor.mjs";
import { createUiCollectionProjector } from "/__sda/browser/ui-collection-projector.mjs";

const h = (...args) => globalThis.React.createElement(...args);

function records(value) {
  return Array.isArray(value) ? value : [];
}

function presentationStyle(presentation) {
  const { colors, spacing, typography, shape } = presentation.tokens;
  return {
    "--sda-color-page": colors.pageSurface,
    "--sda-color-content": colors.contentSurface,
    "--sda-color-supporting": colors.supportingSurface,
    "--sda-color-border": colors.border,
    "--sda-color-text": colors.textPrimary,
    "--sda-color-text-supporting": colors.textSupporting,
    "--sda-color-primary": colors.primaryAction,
    "--sda-color-primary-content": colors.primaryActionContent,
    "--sda-color-secondary": colors.secondaryAction,
    "--sda-color-secondary-content": colors.secondaryActionContent,
    "--sda-color-destructive": colors.destructiveAction,
    "--sda-color-destructive-content": colors.destructiveActionContent,
    "--sda-color-status-surface": colors.statusSurface,
    "--sda-color-status-accent": colors.statusAccent,
    "--sda-color-error-surface": colors.errorSurface,
    "--sda-color-error-accent": colors.errorAccent,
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

function renderDocument(model, accessibleName) {
  const blocks = records(model?.blocks);
  const renderBlock = (block, index) => {
    if (block.kind === "identity") return h("header", { key: index, className: "sda-document-identity" },
      h("h1", null, block.primary), h("h2", null, block.secondary), h("p", null, block.metadata));
    if (block.kind === "section") return h("section", { key: index, className: "sda-document-section" },
      h("h2", null, block.title), ...records(block.content).map(renderBlock));
    if (block.kind === "list") return h("ul", { key: index }, ...records(block.items).map((item, itemIndex) => h("li", { key: itemIndex }, item.text)));
    return h("p", { key: index, className: block.kind === "emphasis" ? "sda-document-emphasis" : undefined }, block.text);
  };
  return h("article", { className: "sda-document-page", role: "document", "aria-label": accessibleName,
    "data-sda-kind": "media", "data-sda-document-model": JSON.stringify(model) }, ...blocks.map(renderBlock));
}

function AuthorityBackedApplication({ application }) {
  const React = globalThis.React;
  const interaction = application.interaction;
  const presentation = application.presentation;
  const [model, setModel] = React.useState(() => createInitialUiState(interaction));
  const [viewport, setViewport] = React.useState(() => presentation.adaptation.selectContext(globalThis.innerWidth));
  const activeRequest = React.useRef(null);
  const state = createUiStateStore(interaction, model, setModel);
  const executor = createUiOperationExecutor({ interaction, state, updateModel: setModel, activeRequest });
  const dispatcher = createUiActionDispatcher(interaction, state, executor);
  const collectionProjector = createUiCollectionProjector(interaction, state);
  React.useEffect(() => {
    const observeViewport = () => setViewport(presentation.adaptation.selectContext(globalThis.innerWidth));
    globalThis.addEventListener("resize", observeViewport);
    observeViewport();
    return () => globalThis.removeEventListener("resize", observeViewport);
  }, [presentation]);

  const semanticItem = (reference) => {
    const item = interaction.resolveDefinition(reference);
    const common = { key: `${reference.semanticKind}:${reference.refId}`, "data-sda-kind": reference.semanticKind, "data-sda-id": reference.refId };
    if (reference.semanticKind === "information") {
      return h("p", { ...common, className: `sda-information sda-${item.importance}`, "aria-label": item.accessibleName,
        "data-sda-hierarchy": "supporting", "data-sda-typography": "supporting" }, item.content);
    }
    if (reference.semanticKind === "input") {
      const inputProps = {
        "data-sda-kind": "input", "data-sda-id": item.inputId, "data-sda-state-id": item.stateId,
        "data-sda-focus": presentation.intent.focus,
        "aria-label": item.accessibleName, value: model.inputs[item.stateId] ?? "",
        onChange: (event) => state.updateInput(item.stateId, event.target.value)
      };
      const control = item.inputIntent === "structured-text" ? h("textarea", { ...inputProps, rows: 10 }) : h("input", { ...inputProps, type: "text" });
      const validation = records(interaction.validation).filter((candidate) => candidate.stateId === item.stateId && model.validation[candidate.validationId]);
      return h("div", { ...common, className: "sda-field", "data-sda-surface": presentation.intent.surfaces.control,
        "data-sda-focus": presentation.intent.focus },
        h("label", { "data-sda-hierarchy": presentation.intent.hierarchy.itemLabel, "data-sda-typography": "label" }, item.label), control,
        ...validation.map((entry) => h("div", {
          key: entry.validationId, role: "alert", "data-sda-kind": "validation", "data-sda-id": entry.validationId,
          "data-sda-state-id": entry.stateId, className: "sda-validation"
        }, entry.message)));
    }
    if (reference.semanticKind === "action") {
      return h("button", {
        ...common, type: "button", className: `sda-action sda-${item.importance}`,
        "data-sda-action-emphasis": presentation.intent.actionEmphasis[item.importance],
        "data-sda-state-disabled": presentation.intent.stateDistinction.disabled,
        "data-sda-focus": presentation.intent.focus,
        "aria-label": item.accessibleName, disabled: !dispatcher.isAvailable(item), onClick: () => { void dispatcher.dispatch(item); }
      }, item.label);
    }
    if (reference.semanticKind === "collection") {
      const rows = collectionProjector.project(item);
      return h("section", { ...common, "data-sda-state-id": item.stateId, "aria-label": item.accessibleName, className: "sda-collection",
        "data-sda-surface": presentation.intent.surfaces.collection, "data-sda-adaptation": presentation.adaptation.collectionOverflow },
        h("h3", { "data-sda-hierarchy": presentation.intent.hierarchy.itemLabel, "data-sda-typography": "label" }, item.label),
        h("table", null,
          h("thead", null, h("tr", null, ...records(item.fields).map((field) => h("th", { key: field.fieldId, scope: "col", "data-sda-field-id": field.fieldId }, field.label)))),
          h("tbody", null, ...rows.map((row, index) => h("tr", { key: index, "data-sda-row": String(index) },
            ...records(item.fields).map((field) => h("td", { key: field.fieldId, "data-sda-field-id": field.fieldId }, displayValue(atPath(row, field.path)))))))));
    }
    const binding = interaction.stateBindingIndex.get(item.stateId);
    const value = state.resolve(binding);
    const live = item.live && item.live !== "off" ? item.live : undefined;
    const role = item.feedbackIntent === "error" ? "alert" : item.feedbackIntent === "status" ? "status" : undefined;
    const surface = presentation.intent.surfaces[item.feedbackIntent];
    const stateDistinction = item.feedbackIntent === "status" ? presentation.intent.stateDistinction.status
      : item.feedbackIntent === "error" ? presentation.intent.stateDistinction.error : undefined;
    const content = displayValue(value);
    return h("section", { ...common, "data-sda-state-id": item.stateId, "aria-label": item.accessibleName, "aria-live": live, role,
      className: `sda-feedback sda-${item.feedbackIntent}`, "data-sda-surface": surface, "data-sda-state-distinction": stateDistinction },
      h("h3", { "data-sda-hierarchy": presentation.intent.hierarchy.itemLabel, "data-sda-typography": "label" }, item.label),
      item.feedbackIntent === "document"
        ? renderDocument(value, item.accessibleName)
        : item.feedbackIntent === "status" ? h("output", null, content) : h("pre", null, content));
  };

  const regionItems = (region) => {
    const result = [];
    let actionRun = [];
    const flushActions = () => {
      if (actionRun.length === 0) return;
      result.push(h("div", { key: `actions:${result.length}`, className: "sda-action-group", "data-sda-adaptation": presentation.adaptation.actionFlow },
        ...actionRun.map(semanticItem)));
      actionRun = [];
    };
    for (const reference of records(region.elements)) {
      if (reference.semanticKind === "action") actionRun.push(reference);
      else { flushActions(); result.push(semanticItem(reference)); }
    }
    flushActions();
    return result;
  };

  const view = presentation.viewIndex.get(interaction.startViewId);
  if (!view) throw new Error(`UI authority has no view '${interaction.startViewId}'.`);
  return h("div", {
    className: `sda-application sda-density-${presentation.density}`,
    style: presentationStyle(presentation),
    "data-sda-ready": "true", "data-sda-view-id": view.viewId, "data-sda-busy": String(model.busy),
    "data-sda-application-id": application.applicationId, "data-sda-viewport-profile": viewport,
    "data-sda-spacing-density": presentation.density, "data-sda-platform-adaptation": presentation.intent.platformAdaptation,
    "data-sda-motion": presentation.intent.motion.stateChange, "data-sda-reduced-motion": presentation.intent.motion.reducedMotionBehavior,
    "data-sda-media": presentation.intent.media
  },
  h("header", null,
    h("h1", { "data-sda-presentation-id": "page-title", "data-sda-hierarchy": presentation.intent.hierarchy.pageTitle, "data-sda-typography": "display" }, application.title),
    h("p", { className: "sda-experience-promise" }, application.experience.promise)),
  ...records(view.regions).map((region) => h("section", {
    key: region.regionId, className: `sda-region sda-layout-${region.layoutIntent}`, "data-sda-region-id": region.regionId,
    "data-sda-grouping": region.layoutIntent, "data-sda-surface": presentation.intent.surfaces.region
  }, h("h2", { "data-sda-hierarchy": presentation.intent.hierarchy.regionTitle, "data-sda-typography": "section" }, region.title),
  h("div", { className: "sda-region-content" }, ...regionItems(region)))));
}

export default async function mountAuthorityApplication(rootId, authorityUrl) {
  if (!globalThis.React || !globalThis.ReactDOM) throw new Error("The admitted React platform runtime is unavailable.");
  const rootElement = document.getElementById(rootId);
  if (!rootElement) throw new Error(`Projected React root '${rootId}' does not exist.`);
  const application = await loadConsumerUiApplication(authorityUrl);
  globalThis.ReactDOM.createRoot(rootElement).render(h(AuthorityBackedApplication, { application }));
}
