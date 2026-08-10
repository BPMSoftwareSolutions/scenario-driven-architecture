import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
  return value;
}

function digest(value) {
  return `sha256:${crypto.createHash("sha256").update(JSON.stringify(canonicalize(value))).digest("hex")}`;
}

function normalizeText(text) {
  if (text === "") return "";
  try { return JSON.parse(text); }
  catch { return text; }
}

function emptyObservations() {
  return { information: [], availability: [], validation: [], state: [], feedback: [], navigation: [], accessibility: [] };
}

function attributeSelector(value) {
  return String(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"');
}

function semanticLocator(tab, kind, id) {
  const native = kind === "input" ? ":is(input,textarea,select)" : kind === "action" ? ":is(button,[role=button])" : "";
  return tab.playwright.locator(`[data-sda-kind="${attributeSelector(kind)}"][data-sda-id="${attributeSelector(id)}"]${native}`);
}

function definition(authority, kind, id) {
  const interaction = authority.interactionAuthority;
  const [property, idName] = kind === "input" ? ["inputs", "inputId"]
    : kind === "action" ? ["actions", "actionId"]
      : kind === "feedback" ? ["feedback", "feedbackId"]
        : kind === "collection" ? ["collections", "collectionId"]
          : ["information", "informationId"];
  return (interaction[property] ?? []).find((item) => item[idName] === id) ?? null;
}

async function feedbackValue(tab, feedbackId) {
  const element = semanticLocator(tab, "feedback", feedbackId);
  const value = element.locator("output, pre", {}).first();
  return normalizeText((await value.count()) > 0 ? await value.innerText({ timeoutMs: 10000 }) : "");
}

async function waitForAction(tab, authority, priorStatus) {
  const status = authority.interactionAuthority.feedback.find((item) => item.feedbackIntent === "status");
  const expires = Date.now() + 120000;
  let changed = false;
  while (Date.now() < expires) {
    const current = await feedbackValue(tab, status.feedbackId);
    changed ||= current !== priorStatus;
    const busy = await tab.playwright.locator('[data-sda-ready="true"]').getAttribute("data-sda-busy", { timeoutMs: 10000 });
    if (changed && busy === "false" && !["Executing", "Querying", "Cancelling"].includes(current)) return;
    await tab.playwright.waitForTimeout(75);
  }
  throw new Error("Projected React action did not reach an observable terminal UI state.");
}

async function observeState(tab, authority, target) {
  const collection = definition(authority, "collection", target);
  if (collection) {
    const rows = await semanticLocator(tab, "collection", target).locator("tbody tr", {}).all();
    const result = [];
    for (const row of rows) {
      const cells = await row.locator("td", {}).allTextContents({ timeoutMs: 10000 });
      result.push(Object.fromEntries(collection.fields.map((field, index) => [field.fieldId, normalizeText(cells[index] ?? "")])));
    }
    return result;
  }
  const state = authority.interactionAuthority.stateBindings.find((item) => item.stateId === target);
  if (!state) return null;
  if (state.source === "user-input") {
    const input = authority.interactionAuthority.inputs.find((item) => item.stateId === target);
    const value = await semanticLocator(tab, "input", input.inputId).evaluate((element) => element.value, undefined, { timeoutMs: 10000 });
    return state.valueIntent === "structured" ? { canonicalDigest: digest(JSON.parse(value)) } : value;
  }
  return null;
}

async function observe(tab, authority, dimension, target) {
  if (dimension === "availability") return semanticLocator(tab, "action", target).isEnabled();
  if (dimension === "accessibility") {
    const kinds = ["input", "action", "feedback", "collection", "information"];
    for (const kind of kinds) {
      const locator = semanticLocator(tab, kind, target);
      if ((await locator.count()) > 0) return { name: await locator.getAttribute("aria-label", { timeoutMs: 10000 }) };
    }
    return { name: null };
  }
  if (dimension === "validation") {
    const locator = semanticLocator(tab, "validation", target);
    return (await locator.count()) > 0 ? await locator.innerText({ timeoutMs: 10000 }) : "";
  }
  if (dimension === "feedback") return feedbackValue(tab, target);
  if (dimension === "information") return semanticLocator(tab, "information", target).innerText({ timeoutMs: 10000 });
  if (dimension === "navigation") return tab.playwright.locator('[data-sda-ready="true"]').getAttribute("data-sda-view-id", { timeoutMs: 10000 });
  if (dimension === "state") return observeState(tab, authority, target);
  return null;
}

async function actionDisposition(tab, authority) {
  if ((await tab.playwright.locator('[data-sda-kind="validation"]').count()) > 0) return "BLOCKED_BY_VALIDATION";
  const status = authority.interactionAuthority.feedback.find((item) => item.feedbackIntent === "status");
  return await feedbackValue(tab, status.feedbackId) === "Failed" ? "FAILED_TO_REALIZE" : "COMPLETED";
}

async function applyVector(tab, origin, authority, vector) {
  await tab.goto(`${origin}/`);
  await tab.playwright.locator('[data-sda-ready="true"]').waitFor({ state: "visible", timeoutMs: 15000 });
  const status = authority.interactionAuthority.feedback.find((item) => item.feedbackIntent === "status");
  const steps = [];
  let vectorDisposition = "COMPLETED";
  for (const step of vector.steps) {
    let interactionDisposition = "COMPLETED";
    const observations = emptyObservations();
    if (step.action === "set-state") {
      const input = authority.interactionAuthority.inputs.find((item) => item.stateId === step.target);
      const value = typeof step.value === "string" ? step.value : JSON.stringify(step.value, null, 2);
      await semanticLocator(tab, "input", input.inputId).fill(value, { timeoutMs: 15000 });
    } else if (step.action === "invoke-action") {
      const action = semanticLocator(tab, "action", step.target);
      if (!await action.isEnabled()) interactionDisposition = "UNAVAILABLE";
      else {
        const priorStatus = await feedbackValue(tab, status.feedbackId);
        await action.click({ timeoutMs: 15000 });
        await waitForAction(tab, authority, priorStatus);
        interactionDisposition = await actionDisposition(tab, authority);
      }
    } else {
      observations[step.dimension].push({ target: step.target, value: await observe(tab, authority, step.dimension, step.target) });
    }
    if (interactionDisposition !== "COMPLETED") vectorDisposition = interactionDisposition;
    steps.push({
      stepId: step.stepId,
      semanticAction: step.action,
      target: step.target,
      interactionDisposition,
      observations
    });
  }
  return { vectorId: vector.vectorId, interactionDisposition: vectorDisposition, steps };
}

async function observeWiring(tab, authority, identity) {
  const requiredInteractions = [
    ...authority.interactionAuthority.inputs.map((item) => ({ semanticKind: "input", refId: item.inputId })),
    ...authority.interactionAuthority.actions.map((item) => ({ semanticKind: "action", refId: item.actionId }))
  ];
  const realizedInteractions = [];
  const unboundRequiredInteractions = [];
  for (const required of requiredInteractions) {
    const locator = semanticLocator(tab, required.semanticKind, required.refId);
    if ((await locator.count()) === 1) realizedInteractions.push({
      ...required,
      nativeRole: required.semanticKind === "action" ? "button" : "textbox",
      nativeLocator: `[data-sda-kind=${required.semanticKind}][data-sda-id=${required.refId}]`
    });
    else unboundRequiredInteractions.push(required);
  }
  const inventedInteractions = [];
  for (const kind of ["input", "action"]) {
    const native = kind === "input" ? ":is(input,textarea,select)" : ":is(button,[role=button])";
    for (const locator of await tab.playwright.locator(`[data-sda-kind="${kind}"]${native}`).all()) {
      const refId = await locator.getAttribute("data-sda-id", { timeoutMs: 10000 });
      if (!requiredInteractions.some((item) => item.semanticKind === kind && item.refId === refId)) inventedInteractions.push({
        semanticKind: kind,
        refId,
        nativeRole: kind === "action" ? "button" : "textbox",
        nativeLocator: `[data-sda-kind=${kind}][data-sda-id=${refId}]`
      });
    }
  }
  return {
    wiringConformanceType: "consumer-ui-wiring-conformance.v1",
    applicationId: authority.applicationId,
    embodimentTarget: "react",
    authorityDigest: identity.authorityDigest,
    requiredInteractions,
    realizedInteractions,
    unboundRequiredInteractions,
    inventedInteractions,
    disposition: unboundRequiredInteractions.length === 0 && inventedInteractions.length === 0 ? "PASS" : "FAIL"
  };
}

export async function runReactUiVectors(tab, options) {
  const workspaceRoot = path.resolve(options.workspaceRoot);
  const projected = path.join(workspaceRoot, "projected");
  const authority = readJson(path.join(projected, "react", "authority", "ui-authority.react.json"));
  const identity = readJson(path.join(projected, "ui-parity", "authority-identity.json"));
  const vectors = readJson(path.join(projected, "ui-parity", "vectors.json"));
  const vectorResults = [];
  for (const vector of vectors.vectors) vectorResults.push(await applyVector(tab, options.origin, authority, vector));
  await tab.goto(`${options.origin}/`);
  await tab.playwright.locator('[data-sda-ready="true"]').waitFor({ state: "visible", timeoutMs: 15000 });
  const wiring = await observeWiring(tab, authority, identity);
  const testimony = {
    testimonyType: "consumer-ui-testimony.v1",
    applicationId: authority.applicationId,
    embodimentTarget: "react",
    authorityDigest: identity.authorityDigest,
    vectorCorpusDigest: digest(vectors),
    executableOrigin: "PROJECTED_ONLY",
    vectorResults
  };
  const testimonyResponse = await fetch(`${options.origin}/__sda/api/testimony/react`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(testimony)
  });
  const wiringResponse = await fetch(`${options.origin}/__sda/api/wiring/react`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(wiring)
  });
  if (!testimonyResponse.ok || !wiringResponse.ok) throw new Error("React UI evidence could not be recorded.");
  return { testimony, wiring };
}
