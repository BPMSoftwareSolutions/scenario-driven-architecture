// GENERIC ADMITTED UI PLATFORM CAPABILITY: sda-react-ui.v1
const h = (...args) => globalThis.React.createElement(...args);

function records(value) {
  return Array.isArray(value) ? value : [];
}

function byId(values, idName, id) {
  const found = records(values).find((candidate) => candidate[idName] === id);
  if (!found) throw new Error(`UI authority has no ${idName} '${id}'.`);
  return found;
}

function atPath(source, dottedPath = "") {
  return dottedPath.split(".").filter(Boolean).reduce((value, segment) => value?.[segment], source);
}

function display(value) {
  if (value === undefined || value === null) return "";
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

function initialModel(authority) {
  const interaction = authority.interactionAuthority;
  const inputs = Object.fromEntries(records(interaction.stateBindings)
    .filter((state) => state.source === "user-input")
    .map((state) => [state.stateId, state.initialValue ?? ""]));
  return { inputs, busy: false, status: "Ready", error: "", result: null, queryResult: null, outcome: null, validation: {} };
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

function viewportProfile(adaptation) {
  if (globalThis.innerWidth <= adaptation.compactMaximumWidth) return "compact";
  if (globalThis.innerWidth >= adaptation.wideMinimumWidth) return "wide";
  return "standard";
}

function stateValue(model, state) {
  if (state.source === "user-input") return model.inputs[state.stateId];
  if (state.source === "execution-busy") return model.busy;
  if (state.source === "execution-status") return model.status;
  if (state.source === "execution-error") return model.error;
  if (state.source === "execution-result") return model.result;
  if (state.source === "query-result") return model.queryResult;
  if (state.source === "outcome") return atPath(model.outcome, state.path);
  throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: state source '${state.source}'.`);
}

function validationFailure(interaction, stateId, value) {
  for (const validation of records(interaction.validation).filter((candidate) => candidate.stateId === stateId)) {
    if (validation.rule === "required" && (value === null || value === undefined || String(value).trim() === "")) return validation;
    if (validation.rule === "json") {
      try { JSON.parse(String(value)); }
      catch { return validation; }
    }
  }
  return null;
}

async function requestJson(path, options) {
  const response = await fetch(path, options);
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? `UI platform request failed with ${response.status}.`);
  return value;
}

function AuthorityBackedApplication({ authority }) {
  const React = globalThis.React;
  const interaction = authority.interactionAuthority;
  const presentation = authority.presentationProfile;
  const [model, setModel] = React.useState(() => initialModel(authority));
  const [viewport, setViewport] = React.useState(() => viewportProfile(presentation.adaptation));
  const activeRequest = React.useRef(null);
  const states = new Map(records(interaction.stateBindings).map((state) => [state.stateId, state]));
  const operations = new Map(records(interaction.operations).map((operation) => [operation.operationId, operation]));
  React.useEffect(() => {
    const observeViewport = () => setViewport(viewportProfile(presentation.adaptation));
    globalThis.addEventListener("resize", observeViewport);
    observeViewport();
    return () => globalThis.removeEventListener("resize", observeViewport);
  }, [presentation]);

  const available = (action) => {
    const availability = action.availability;
    const state = states.get(availability.stateId);
    const actual = stateValue(model, state);
    return availability.operator === "equals" ? actual === availability.value : actual !== availability.value;
  };

  const updateInput = (stateId, value) => setModel((current) => ({
    ...current,
    inputs: { ...current.inputs, [stateId]: value },
    validation: Object.fromEntries(Object.entries(current.validation).filter(([, entry]) => entry.stateId !== stateId))
  }));

  const invoke = async (action) => {
    if (!available(action)) return;
    const operation = operations.get(action.operationId);
    if (!operation) throw new Error(`Unknown UI operation '${action.operationId}'.`);
    if (operation.kind === "cancel") {
      setModel((current) => ({ ...current, status: "Cancelling" }));
      activeRequest.current?.abort();
      return;
    }
    if (operation.kind === "load-fixture") {
      setModel((current) => ({ ...current, busy: true, error: "", validation: {} }));
      try {
        const fixture = await requestJson(`/__sda/api/fixture?fixtureId=${encodeURIComponent(operation.fixtureId)}`);
        setModel((current) => ({
          ...current,
          busy: false,
          status: `Loaded ${operation.fixtureId}`,
          inputs: { ...current.inputs, [operation.targetStateId]: JSON.stringify(fixture.input, null, 2) }
        }));
      } catch (error) {
        setModel((current) => ({ ...current, busy: false, status: "Failed", error: error.message }));
      }
      return;
    }
    if (operation.kind === "execute-capability") {
      const failure = validationFailure(interaction, operation.inputStateId, model.inputs[operation.inputStateId]);
      if (failure) {
        setModel((current) => ({
          ...current,
          status: "Failed",
          error: failure.message,
          validation: { [failure.validationId]: failure }
        }));
        return;
      }
      const request = new AbortController();
      activeRequest.current = request;
      setModel((current) => ({ ...current, busy: true, status: "Executing", error: "", validation: {} }));
      try {
        const result = await requestJson("/__sda/api/execute", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ input: JSON.parse(model.inputs[operation.inputStateId]) }),
          signal: request.signal
        });
        setModel((current) => ({
          ...current,
          busy: false,
          status: result.disposition,
          result,
          queryResult: null,
          outcome: result.outcome,
          error: ""
        }));
      } catch (error) {
        const cancelled = error.name === "AbortError";
        setModel((current) => ({ ...current, busy: false, status: cancelled ? "Cancelled" : "Failed", error: cancelled ? "" : error.message }));
      } finally {
        activeRequest.current = null;
      }
      return;
    }
    if (operation.kind === "execute-query") {
      if (model.outcome === null) {
        setModel((current) => ({ ...current, status: "Failed", error: "A capability outcome is required before a query can execute." }));
        return;
      }
      const params = Object.fromEntries(records(operation.parameterBindings).map((binding) => [binding.parameter, model.inputs[binding.stateId]]));
      const request = new AbortController();
      activeRequest.current = request;
      setModel((current) => ({ ...current, busy: true, status: "Querying", error: "" }));
      try {
        const queryResult = await requestJson("/__sda/api/query", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ profile: model.outcome, queryId: operation.queryId, params }),
          signal: request.signal
        });
        setModel((current) => ({ ...current, busy: false, status: "Query completed", queryResult, error: "" }));
      } catch (error) {
        const cancelled = error.name === "AbortError";
        setModel((current) => ({ ...current, busy: false, status: cancelled ? "Cancelled" : "Failed", error: cancelled ? "" : error.message }));
      } finally {
        activeRequest.current = null;
      }
      return;
    }
    throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: UI operation kind '${operation.kind}'.`);
  };

  const definition = (reference) => {
    if (reference.semanticKind === "information") return byId(interaction.information, "informationId", reference.refId);
    if (reference.semanticKind === "input") return byId(interaction.inputs, "inputId", reference.refId);
    if (reference.semanticKind === "action") return byId(interaction.actions, "actionId", reference.refId);
    if (reference.semanticKind === "collection") return byId(interaction.collections, "collectionId", reference.refId);
    if (reference.semanticKind === "feedback") return byId(interaction.feedback, "feedbackId", reference.refId);
    throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: semantic kind '${reference.semanticKind}'.`);
  };

  const semanticItem = (reference) => {
    const item = definition(reference);
    const common = { key: `${reference.semanticKind}:${reference.refId}`, "data-sda-kind": reference.semanticKind, "data-sda-id": reference.refId };
    if (reference.semanticKind === "information") {
      return h("p", { ...common, className: `sda-information sda-${item.importance}`, "aria-label": item.accessibility.name,
        "data-sda-hierarchy": "supporting", "data-sda-typography": "supporting" }, item.content);
    }
    if (reference.semanticKind === "input") {
      const inputProps = {
        "data-sda-kind": "input", "data-sda-id": item.inputId, "data-sda-state-id": item.stateId,
        "data-sda-focus": presentation.intent.focus,
        "aria-label": item.accessibility.name, value: model.inputs[item.stateId] ?? "",
        onChange: (event) => updateInput(item.stateId, event.target.value)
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
        "aria-label": item.accessibility.name, disabled: !available(item), onClick: () => { void invoke(item); }
      }, item.label);
    }
    if (reference.semanticKind === "collection") {
      const state = states.get(item.stateId);
      const rows = records(stateValue(model, state));
      return h("section", { ...common, "data-sda-state-id": item.stateId, "aria-label": item.accessibility.name, className: "sda-collection",
        "data-sda-surface": presentation.intent.surfaces.collection, "data-sda-adaptation": presentation.adaptation.collectionOverflow },
        h("h3", { "data-sda-hierarchy": presentation.intent.hierarchy.itemLabel, "data-sda-typography": "label" }, item.label),
        h("table", null,
          h("thead", null, h("tr", null, ...records(item.fields).map((field) => h("th", { key: field.fieldId, scope: "col", "data-sda-field-id": field.fieldId }, field.label)))),
          h("tbody", null, ...rows.map((row, index) => h("tr", { key: index, "data-sda-row": String(index) },
            ...records(item.fields).map((field) => h("td", { key: field.fieldId, "data-sda-field-id": field.fieldId }, display(atPath(row, field.path)))))))));
    }
    const state = states.get(item.stateId);
    const value = stateValue(model, state);
    const live = item.accessibility.live && item.accessibility.live !== "off" ? item.accessibility.live : undefined;
    const role = item.feedbackIntent === "error" ? "alert" : item.feedbackIntent === "status" ? "status" : undefined;
    const surface = presentation.intent.surfaces[item.feedbackIntent];
    const stateDistinction = item.feedbackIntent === "status" ? presentation.intent.stateDistinction.status
      : item.feedbackIntent === "error" ? presentation.intent.stateDistinction.error : undefined;
    return h("section", { ...common, "data-sda-state-id": item.stateId, "aria-label": item.accessibility.name, "aria-live": live, role,
      className: `sda-feedback sda-${item.feedbackIntent}`, "data-sda-surface": surface, "data-sda-state-distinction": stateDistinction },
      h("h3", { "data-sda-hierarchy": presentation.intent.hierarchy.itemLabel, "data-sda-typography": "label" }, item.label),
      item.feedbackIntent === "status" ? h("output", null, display(value)) : h("pre", null, display(value)));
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
    for (const reference of records(region.items)) {
      if (reference.semanticKind === "action") actionRun.push(reference);
      else { flushActions(); result.push(semanticItem(reference)); }
    }
    flushActions();
    return result;
  };

  const view = byId(presentation.views, "viewId", interaction.startViewId);
  return h("div", {
    className: `sda-application sda-density-${presentation.density}`,
    style: presentationStyle(presentation),
    "data-sda-ready": "true", "data-sda-view-id": view.viewId, "data-sda-busy": String(model.busy),
    "data-sda-application-id": authority.applicationId, "data-sda-viewport-profile": viewport,
    "data-sda-spacing-density": presentation.density, "data-sda-platform-adaptation": presentation.intent.platformAdaptation,
    "data-sda-motion": presentation.intent.motion.stateChange, "data-sda-reduced-motion": presentation.intent.motion.reducedMotionBehavior,
    "data-sda-media": presentation.intent.media
  },
  h("header", null,
    h("h1", { "data-sda-presentation-id": "page-title", "data-sda-hierarchy": presentation.intent.hierarchy.pageTitle, "data-sda-typography": "display" }, authority.title),
    h("p", { className: "sda-experience-promise" }, authority.experienceAuthority.promise)),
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
  const authority = await requestJson(authorityUrl);
  globalThis.ReactDOM.createRoot(rootElement).render(h(AuthorityBackedApplication, { authority }));
}
