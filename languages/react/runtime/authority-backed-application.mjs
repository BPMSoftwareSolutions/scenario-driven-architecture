// GENERIC ADMITTED UI PLATFORM CAPABILITY: sda-react-ui.v1
import { atPath, displayValue, loadConsumerUiApplication } from "/__sda/browser/consumer-ui-semantic-model.mjs";
import { createInitialUiState, createUiStateStore } from "/__sda/browser/ui-state-store.mjs";
import { createUiActionDispatcher, createUiOperationExecutor } from "/__sda/browser/ui-operation-executor.mjs";
import { createUiCollectionProjector } from "/__sda/browser/ui-collection-projector.mjs";

const h = (...args) => globalThis.React.createElement(...args);

function records(value) {
  return Array.isArray(value) ? value : [];
}

function titleize(value) {
  return String(value ?? "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replaceAll(/[-_]/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function scalarEntries(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.entries(value).filter(([, item]) => item === null || ["string", "number", "boolean"].includes(typeof item));
}

function renderStructured(value, intent) {
  if (value === undefined || value === null) return h("p", { className: "sda-empty" }, "Available after capability execution.");
  if (intent === "proof" && Array.isArray(value.executions)) {
    return h("ol", { className: "sda-proof-steps" }, ...value.executions.map((execution, index) => h("li", { key: `${execution.scenarioId}:${index}` },
      h("span", { className: "sda-proof-index" }, String(index + 1)),
      h("span", null, h("strong", null, titleize(execution.scenarioId)), h("small", null, execution.disposition ?? "observed")))));
  }
  const entries = scalarEntries(value);
  if (entries.length > 0) return h("dl", { className: `sda-structured sda-structured-${intent}` },
    ...entries.map(([key, item]) => h("div", { key }, h("dt", null, titleize(key)), h("dd", null, displayValue(item)))));
  return h("pre", null, displayValue(value));
}

function renderCollection(item, rows) {
  const intent = item.presentationIntent ?? "tabular";
  const fieldValue = (row, field) => atPath(row, field.path);
  if (intent === "metrics") {
    const statusField = records(item.fields).find((field) => field.fieldId === "status") ?? records(item.fields)[0];
    const counts = rows.reduce((result, row) => {
      const status = String(fieldValue(row, statusField) ?? "unknown").toLowerCase();
      result[status] = (result[status] ?? 0) + 1;
      return result;
    }, {});
    const supported = counts.supported ?? 0;
    const partial = counts.partial ?? 0;
    const gaps = (counts.unsupported ?? 0) + (counts.gap ?? 0);
    const coverage = rows.length === 0 ? 0 : Math.round(((supported + partial * .5) / rows.length) * 100);
    return h("div", { className: "sda-metrics" },
      ...[[supported, "Supported", "supported"], [partial, "Partial", "partial"], [gaps, "Gaps", "gap"], [`${coverage}%`, "Evidence coverage", "coverage"]]
        .map(([value, label, tone]) => h("div", { key: label, className: `sda-metric sda-tone-${tone}` }, h("strong", null, value), h("span", null, label))));
  }
  if (["cards", "lineage", "steps", "navigation"].includes(intent)) {
    const listTag = intent === "steps" ? "ol" : "div";
    return h(listTag, { className: `sda-collection-${intent}` }, ...rows.map((row, index) => {
      const cells = records(item.fields).map((field) => ({ field, value: fieldValue(row, field) }));
      const status = cells.find(({ field }) => field.fieldId === "status");
      return h("article", { key: index, className: "sda-collection-card", "data-sda-row": String(index) },
        intent === "steps" ? h("span", { className: "sda-proof-index" }, String(index + 1)) : null,
        ...cells.map(({ field, value }, fieldIndex) => h("div", { key: field.fieldId, className: `sda-card-field sda-card-field-${field.fieldId}` },
          fieldIndex === 0 ? h("strong", null, displayValue(value)) : h("small", null, field.label),
          fieldIndex === 0 ? null : h("span", { className: status?.field === field ? `sda-status-badge sda-tone-${String(value).toLowerCase()}` : undefined }, displayValue(value)),
          intent === "lineage" && fieldIndex < cells.length - 1 ? h("b", { className: "sda-lineage-arrow", "aria-hidden": "true" }, "→") : null)));
    }));
  }
  return h("table", null,
    h("thead", null, h("tr", null, ...records(item.fields).map((field) => h("th", { key: field.fieldId, scope: "col", "data-sda-field-id": field.fieldId }, field.label)))),
    h("tbody", null, ...rows.map((row, index) => h("tr", { key: index, "data-sda-row": String(index) },
      ...records(item.fields).map((field) => h("td", { key: field.fieldId, "data-sda-field-id": field.fieldId }, displayValue(fieldValue(row, field))))))));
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

function structuredValue(value) {
  if (typeof value !== "string") return value;
  const candidate = value.trim();
  if (!(candidate.startsWith("{") || candidate.startsWith("["))) return value;
  try { return JSON.parse(candidate); } catch { return value; }
}

class UiProjectionBoundary extends globalThis.React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return h("section", { role: "alert", className: "sda-projection-error", "data-sda-ready": "false" },
      `UI projection failed: ${this.state.error instanceof Error ? this.state.error.message : String(this.state.error)}`);
  }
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
        "data-sda-commit-operation-id": item.commitOperationId || undefined,
        "data-sda-focus": presentation.intent.focus,
        "aria-label": item.accessibleName, placeholder: item.placeholder, value: model.inputs[item.stateId] ?? "",
        onChange: (event) => state.updateInput(item.stateId, event.target.value)
      };
      let control;
      if (item.inputIntent === "file-selection") {
        const selected = (() => { try { return JSON.parse(model.inputs[item.stateId] ?? "{}").fileName ?? ""; } catch { return ""; } })();
        control = h("div", { className: "sda-file-input" },
          h("input", { ...inputProps, value: undefined, placeholder: undefined, type: "file", accept: item.acceptedFileTypes.join(","),
            onChange: async (event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              const bytes = new Uint8Array(await file.arrayBuffer());
              let binary = "";
              for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
              const serialized = JSON.stringify({ fileName: file.name, mediaType: file.type || "application/octet-stream", contentBase64: btoa(binary) });
              state.updateInput(item.stateId, serialized);
              if (item.commitOperationId) {
                const operation = interaction.operationIndex.get(item.commitOperationId);
                if (!operation) throw new Error(`Unknown input commit operation '${item.commitOperationId}'.`);
                await executor.execute(operation, { [item.stateId]: serialized });
              }
            } }),
          h("span", { className: "sda-file-name", "aria-live": "polite" }, selected || "No document selected"));
      } else control = item.inputIntent === "structured-text" ? h("textarea", { ...inputProps, rows: 10 }) : h("input", { ...inputProps, type: "text" });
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
      const semanticRows = rows.map((row) => Object.fromEntries(records(item.fields).map((field) => [field.fieldId, atPath(row, field.path)])));
      return h("section", { ...common, "data-sda-state-id": item.stateId, "aria-label": item.accessibleName, className: "sda-collection",
        "data-sda-surface": presentation.intent.surfaces.collection, "data-sda-adaptation": presentation.adaptation.collectionOverflow,
        "data-sda-presentation-intent": item.presentationIntent, "data-sda-collection-value": JSON.stringify(semanticRows) },
        h("h3", { "data-sda-hierarchy": presentation.intent.hierarchy.itemLabel, "data-sda-typography": "label" }, item.label),
        renderCollection(item, rows));
    }
    const binding = interaction.stateBindingIndex.get(item.stateId);
    const value = state.resolve(binding);
    const live = item.live && item.live !== "off" ? item.live : undefined;
    const role = item.feedbackIntent === "error" ? "alert" : item.feedbackIntent === "status" ? "status" : undefined;
    const surface = presentation.intent.surfaces[item.feedbackIntent];
    const stateDistinction = item.feedbackIntent === "status" ? presentation.intent.stateDistinction.status
      : item.feedbackIntent === "error" ? presentation.intent.stateDistinction.error : undefined;
    const content = displayValue(value);
    const admittedValue = item.feedbackIntent === "document" ? structuredValue(value) : value;
    return h("section", { ...common, "data-sda-state-id": item.stateId, "aria-label": item.accessibleName, "aria-live": live, role,
      className: `sda-feedback sda-${item.feedbackIntent}`, "data-sda-surface": surface, "data-sda-state-distinction": stateDistinction,
      "data-sda-presentation-intent": item.presentationIntent, "data-sda-feedback-value": JSON.stringify(admittedValue) },
      h("h3", { "data-sda-hierarchy": presentation.intent.hierarchy.itemLabel, "data-sda-typography": "label" }, item.label),
      item.feedbackIntent === "document"
        ? renderDocument(admittedValue, item.accessibleName)
        : item.feedbackIntent === "status" ? h("output", null, content) : renderStructured(value, item.presentationIntent));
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
  h("header", { className: "sda-topbar" },
    h("div", { className: "sda-brand-mark", "aria-hidden": "true" }, application.title.split(/\s+/).map((word) => word[0]).slice(0, 2).join("")),
    h("div", { className: "sda-brand-copy" },
      h("h1", { "data-sda-presentation-id": "page-title", "data-sda-hierarchy": presentation.intent.hierarchy.pageTitle, "data-sda-typography": "display" }, application.title),
      h("p", { className: "sda-experience-promise" }, application.experience.promise))),
  h("main", { className: `sda-view sda-view-${view.layoutIntent}`, "data-sda-experience-pattern": presentation.intent.experiencePattern },
  ...records(view.regions).map((region) => h("section", {
    key: region.regionId, className: `sda-region sda-layout-${region.layoutIntent}`, "data-sda-region-id": region.regionId,
    "data-sda-region-role": region.role, "data-sda-region-importance": region.importance,
    "data-sda-grouping": region.layoutIntent, "data-sda-surface": presentation.intent.surfaces.region
  }, h("h2", { "data-sda-hierarchy": presentation.intent.hierarchy.regionTitle, "data-sda-typography": "section" }, region.title),
  h("div", { className: "sda-region-content" }, ...regionItems(region))))));
}

export default async function mountAuthorityApplication(rootId, authorityUrl) {
  if (!globalThis.React || !globalThis.ReactDOM) throw new Error("The admitted React platform runtime is unavailable.");
  const rootElement = document.getElementById(rootId);
  if (!rootElement) throw new Error(`Projected React root '${rootId}' does not exist.`);
  try {
    const application = await loadConsumerUiApplication(authorityUrl);
    globalThis.ReactDOM.createRoot(rootElement).render(h(UiProjectionBoundary, null, h(AuthorityBackedApplication, { application })));
  } catch (error) {
    rootElement.setAttribute("data-sda-ready", "false"); rootElement.setAttribute("role", "alert");
    rootElement.textContent = `UI projection failed: ${error instanceof Error ? error.message : String(error)}`;
    throw error;
  }
}
