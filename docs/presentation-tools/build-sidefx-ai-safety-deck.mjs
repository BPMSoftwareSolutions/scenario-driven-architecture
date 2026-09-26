import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

function usage() {
  console.error([
    "Usage: node build-sidefx-ai-safety-deck.mjs \\",
    "  --source-pptx <reference.pptx> --cover-image <image.png> --output <output.pptx> \\",
    "  [--workspace <directory>] [--build-dir <directory>] [--staging-dir <directory>]",
    "",
    "Required environment variables: SKILL_DIR, RUNTIME_PYTHON",
    "Set RUNTIME_NODE_MODULES when @oai/artifact-tool is not available through normal module resolution.",
  ].join("\n"));
}

function parseArgs(argv) {
  const options = {};
  const known = new Set(["workspace", "source-pptx", "cover-image", "output", "build-dir", "staging-dir"]);

  for (let index = 0; index < argv.length; index += 2) {
    const token = argv[index];
    const value = argv[index + 1];
    if (!token?.startsWith("--") || !known.has(token.slice(2)) || !value || value.startsWith("--")) {
      usage();
      throw new Error(`Invalid or incomplete option: ${token ?? "<missing>"}`);
    }
    const key = token.slice(2).replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
    options[key] = value;
  }

  return options;
}

async function loadArtifactTool() {
  try {
    return await import("@oai/artifact-tool");
  } catch (originalError) {
    const runtimeNodeModules = process.env.RUNTIME_NODE_MODULES;
    if (!runtimeNodeModules) {
      throw new Error(
        "Could not load @oai/artifact-tool. Run with the bundled presentation runtime or set RUNTIME_NODE_MODULES.",
        { cause: originalError },
      );
    }
    const requireFromRuntime = createRequire(path.join(path.resolve(runtimeNodeModules), "package.json"));
    return import(pathToFileURL(requireFromRuntime.resolve("@oai/artifact-tool")).href);
  }
}

const args = parseArgs(process.argv.slice(2));
const required = {
  "--source-pptx": args.sourcePptx,
  "--cover-image": args.coverImage,
  "--output": args.output,
  SKILL_DIR: process.env.SKILL_DIR,
  RUNTIME_PYTHON: process.env.RUNTIME_PYTHON,
};
const missing = Object.entries(required).filter(([, value]) => !value).map(([name]) => name);
if (missing.length > 0) {
  usage();
  throw new Error(`Missing required values: ${missing.join(", ")}`);
}

const WORKSPACE = path.resolve(args.workspace ?? process.cwd());
const BUILD_DIR = path.resolve(WORKSPACE, args.buildDir ?? ".presentation-build/sidefx-ai-safety");
const STAGING_DIR = path.resolve(WORKSPACE, args.stagingDir ?? ".presentation-finalizer/sidefx-ai-safety");
const FINAL_PPTX = path.resolve(WORKSPACE, args.output);
const SOURCE_PPTX = path.resolve(args.sourcePptx);
const IMAGE_PATH = path.resolve(args.coverImage);
const SKILL_DIR = path.resolve(process.env.SKILL_DIR);
const RUNTIME_PYTHON = path.resolve(process.env.RUNTIME_PYTHON);

if (FINAL_PPTX !== WORKSPACE && !FINAL_PPTX.startsWith(`${WORKSPACE}${path.sep}`)) {
  throw new Error("--output must resolve inside --workspace so the presentation finalizer can validate it.");
}

for (const [label, filePath] of [["source presentation", SOURCE_PPTX], ["cover image", IMAGE_PATH]]) {
  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat?.isFile()) throw new Error(`The ${label} does not exist or is not a file: ${filePath}`);
}
if (await fs.stat(FINAL_PPTX).catch(() => null)) {
  throw new Error(`Refusing to overwrite an existing output. Choose a new --output path: ${FINAL_PPTX}`);
}

const { Presentation, PresentationFile } = await loadArtifactTool();
const SOURCE_SHA256 = createHash("sha256").update(await fs.readFile(SOURCE_PPTX)).digest("hex");

const { finalizePresentation } = await import(pathToFileURL(
  path.join(SKILL_DIR, "container_tools/artifact_tool_utils.mjs"),
).href);

await fs.mkdir(BUILD_DIR, { recursive: true });
await fs.mkdir(STAGING_DIR, { recursive: true });
await fs.mkdir(path.dirname(FINAL_PPTX), { recursive: true });

const W = 1279.968;
const H = 720;
const presentation = Presentation.create({ slideSize: { width: W, height: H } });

const C = {
  bg: "#06111F",
  bg2: "#0A192B",
  panel: "#142A43",
  panel2: "#102238",
  panel3: "#0C1C30",
  white: "#F4F7FB",
  muted: "#A8B8CA",
  muted2: "#6F849B",
  line: "#294767",
  lineSoft: "#1B334D",
  gold: "#F6B94D",
  goldSoft: "#F6B94D/18",
  blue: "#45A7FF",
  blueSoft: "#45A7FF/18",
  teal: "#4DE0B0",
  tealSoft: "#4DE0B0/17",
  coral: "#FF5F70",
  coralSoft: "#FF5F70/17",
  purple: "#A98AF2",
  purpleSoft: "#A98AF2/17",
};

const FONT_TITLE = "Aptos Display";
const FONT_BODY = "Aptos";
const FONT_CODE = "Cascadia Code";

function addShape(slide, { x, y, w, h, fill = C.panel, stroke = C.line, strokeWidth = 1.5, radius = 16, name, shadow }) {
  return slide.shapes.add({
    geometry: "roundRect",
    name,
    position: { left: x, top: y, width: w, height: h },
    fill,
    line: { style: "solid", fill: stroke, width: strokeWidth },
    borderRadius: radius,
    ...(shadow ? { shadow } : {}),
  });
}

function addText(slide, text, {
  x, y, w, h,
  size = 22,
  color = C.white,
  bold = false,
  font = FONT_BODY,
  align = "left",
  valign = "top",
  autoFit = "shrinkText",
  insets = { top: 0, right: 0, bottom: 0, left: 0 },
  lineSpacing = 1,
  name,
} = {}) {
  const shape = slide.shapes.add({
    geometry: "textbox",
    name,
    position: { left: x, top: y, width: w, height: h },
    fill: "none",
    line: { fill: "none", width: 0 },
  });
  shape.text = text;
  shape.text.style = {
    typeface: font,
    fontSize: size,
    bold,
    color,
    alignment: align,
    verticalAlignment: valign,
    autoFit,
    wrap: "square",
    insets,
    lineSpacing,
  };
  return shape;
}

function addLabel(slide, text, { x, y, w, h = 28, color = C.gold, fill = "none", stroke = "none", size = 13, align = "left" }) {
  const shape = slide.shapes.add({
    geometry: fill === "none" ? "textbox" : "roundRect",
    position: { left: x, top: y, width: w, height: h },
    fill,
    line: { style: "solid", fill: stroke, width: stroke === "none" ? 0 : 1 },
    borderRadius: 8,
  });
  shape.text = text;
  shape.text.style = {
    typeface: FONT_BODY,
    fontSize: size,
    bold: true,
    color,
    alignment: align,
    verticalAlignment: "middle",
    autoFit: "shrinkText",
    insets: { top: 4, right: 8, bottom: 4, left: 8 },
  };
  return shape;
}

function setBoxText(shape, text, { size = 20, color = C.white, bold = true, font = FONT_BODY, align = "center", valign = "middle", insets = 12 } = {}) {
  shape.text = text;
  shape.text.style = {
    typeface: font,
    fontSize: size,
    bold,
    color,
    alignment: align,
    verticalAlignment: valign,
    autoFit: "shrinkText",
    wrap: "square",
    insets: { top: insets, right: insets, bottom: insets, left: insets },
  };
  return shape;
}

function addHeader(slide, number, title, subtitle) {
  slide.background.fill = C.bg;
  addText(slide, title, { x: 62, y: 34, w: 1100, h: 56, size: 40, font: FONT_TITLE, bold: true, color: C.white, valign: "middle", autoFit: "none" });
  if (subtitle) addText(slide, subtitle, { x: 64, y: 94, w: 1120, h: 38, size: 18, color: C.muted, valign: "middle", autoFit: "none" });
  addText(slide, "SideFX", { x: 1160, y: 38, w: 72, h: 24, size: 15, bold: true, color: C.gold, align: "right", valign: "middle" });
  slide.shapes.add({ geometry: "rect", position: { left: 64, top: 137, width: 1152, height: 1.5 }, fill: C.lineSoft, line: { fill: "none", width: 0 } });
  addText(slide, `SideFX capability-governed AI architecture`, { x: 64, y: 682, w: 320, h: 18, size: 11, color: C.muted2, valign: "middle" });
  addText(slide, String(number).padStart(2, "0"), { x: 1162, y: 680, w: 54, h: 20, size: 12, color: C.muted2, bold: true, align: "right", valign: "middle" });
}

function connect(slide, from, to, { color = C.line, width = 2, kind = "straight", fromSide = "right", toSide = "left", head = true, dashed = false } = {}) {
  return slide.shapes.connect(from, to, {
    kind,
    fromSide,
    toSide,
    line: { style: dashed ? "dashed" : "solid", fill: color, width },
    ...(head ? { tail: { type: "triangle", width: "sm", length: "sm" } } : {}),
  });
}

function addStep(slide, { x, y, w, h, label, accent = C.blue, fill = C.panel, size = 18 }) {
  const shape = addShape(slide, { x, y, w, h, fill, stroke: accent, strokeWidth: 1.7, radius: 14 });
  setBoxText(shape, label, { size, color: C.white, bold: true });
  return shape;
}

function notes(slide, lines) {
  slide.speakerNotes.textFrame.setText(lines);
  slide.speakerNotes.setVisible(true);
}

// Slide 1: Cover
{
  const slide = presentation.slides.add();
  const imageBytes = new Uint8Array(await fs.readFile(IMAGE_PATH));
  slide.images.add({
    blob: imageBytes,
    contentType: "image/png",
    alt: "Abstract illustration of a neural network connected to a bounded execution circuit",
    fit: "cover",
    position: { left: 0, top: 0, width: W, height: H },
  });
  slide.shapes.add({ geometry: "rect", position: { left: 0, top: 0, width: 640, height: H }, fill: "#020A15/96", line: { fill: "none", width: 0 } });
  slide.shapes.add({ geometry: "rect", position: { left: 560, top: 0, width: 160, height: H }, fill: "#020A15/48", line: { fill: "none", width: 0 } });
  addText(slide, "SideFX", { x: 66, y: 54, w: 180, h: 36, size: 22, bold: true, color: C.gold, valign: "middle" });
  addText(slide, "Capability-Governed\nAI Architecture", { x: 64, y: 124, w: 560, h: 178, size: 54, bold: true, font: FONT_TITLE, color: C.white, valign: "middle", autoFit: "shrinkText", lineSpacing: 0.92 });
  addText(slide, "Separate model creativity from execution authority.", { x: 68, y: 318, w: 500, h: 58, size: 24, color: C.muted, valign: "middle" });
  addLabel(slide, "AI SAFETY  /  SECURITY  /  CAPABILITY CONTROL", { x: 68, y: 415, w: 470, h: 36, color: C.white, fill: C.goldSoft, stroke: C.gold, size: 13, align: "center" });
  const stages = ["Human intent", "Admitted capability", "Bounded effect", "Evidence"];
  const xs = [68, 208, 386, 516];
  stages.forEach((stage, index) => {
    addText(slide, stage, { x: xs[index], y: 625, w: index === 1 ? 150 : 116, h: 28, size: 14, color: index === 0 ? C.gold : C.muted, bold: index === 0, align: "center", valign: "middle" });
    if (index < stages.length - 1) slide.shapes.add({ geometry: "line", position: { left: xs[index] + (index === 1 ? 152 : 116), top: 639, width: 22, height: 0 }, fill: "none", line: { style: "solid", fill: C.line, width: 2 } });
  });
  notes(slide, [
    "Open with the core claim: the architecture treats model output as untrusted data until admitted authority interprets it.",
    "The deck focuses on control of effects. It does not claim general model alignment.",
  ]);
}

// Slide 2: Unsafe path
{
  const slide = presentation.slides.add();
  addHeader(slide, 2, "Unsafe agent execution path", "A common unsafe pattern gives model output direct access to tools, host resources, and credentials");
  addLabel(slide, "MODEL-CONTROLLED PATH", { x: 66, y: 158, w: 250, h: 30, color: C.coral, fill: C.coralSoft, stroke: C.coral, size: 13, align: "center" });
  const steps = [
    { label: "MODEL\nresponse", accent: C.coral, w: 176 },
    { label: "TOOL\nselection", accent: C.coral, w: 176 },
    { label: "HOST ACCESS\nnetwork + files", accent: C.coral, w: 205 },
    { label: "CREDENTIALS\nand providers", accent: C.coral, w: 205 },
    { label: "EFFECT\nunbounded", accent: C.coral, w: 150, fill: C.coral },
  ];
  let x = 66;
  const boxes = [];
  for (const step of steps) {
    const s = addStep(slide, { x, y: 246, w: step.w, h: 120, label: step.label, accent: step.accent, fill: step.fill ?? C.panel, size: 19 });
    if (step.fill === C.coral) setBoxText(s, step.label, { size: 19, color: C.white, bold: true });
    boxes.push(s);
    x += step.w + 55;
  }
  for (let i = 0; i < boxes.length - 1; i += 1) connect(slide, boxes[i], boxes[i + 1], { color: C.coral, width: 3 });
  addText(slide, "Prompt rules cannot remove authority that the runtime already exposed.", { x: 195, y: 430, w: 890, h: 48, size: 27, bold: true, color: C.white, align: "center", valign: "middle" });
  const goal = addShape(slide, { x: 270, y: 520, w: 740, h: 72, fill: C.gold, stroke: C.gold, radius: 16, shadow: "shadow-md" });
  setBoxText(goal, "Design goal: no general-purpose path from model text to effect", { size: 22, color: C.bg, bold: true });
  notes(slide, [
    "Frame this as a common unsafe pattern, not a measured claim about most agent harnesses.",
    "The risk comes from combining probabilistic output with general-purpose execution and credential access.",
  ]);
}

// Slide 3: Capability authority
{
  const slide = presentation.slides.add();
  addHeader(slide, 3, "Capability authority owns execution", "The model proposes a capability and input. The estate resolves a declared circuit");
  const model = addStep(slide, { x: 76, y: 255, w: 200, h: 136, label: "MODEL\nadds context", accent: C.blue, fill: C.panel, size: 22 });
  const proposal = addShape(slide, { x: 318, y: 286, w: 190, h: 74, fill: C.gold, stroke: C.gold, radius: 14 });
  setBoxText(proposal, "capabilityId\n+ input", { size: 19, color: C.bg, bold: true, font: FONT_CODE });
  const authority = addShape(slide, { x: 552, y: 205, w: 420, h: 235, fill: C.panel2, stroke: C.gold, strokeWidth: 2, radius: 24, shadow: "shadow-lg" });
  addText(slide, "CAPABILITY AUTHORITY", { x: 602, y: 242, w: 320, h: 40, size: 26, bold: true, color: C.white, align: "center", valign: "middle" });
  addText(slide, "Contract admission", { x: 622, y: 304, w: 280, h: 28, size: 18, color: C.muted, align: "center", valign: "middle" });
  addText(slide, "Declared graph + provider binding", { x: 604, y: 344, w: 316, h: 28, size: 18, color: C.muted, align: "center", valign: "middle" });
  addText(slide, "Vault-backed credential release", { x: 604, y: 384, w: 316, h: 28, size: 18, color: C.muted, align: "center", valign: "middle" });
  const effect = addStep(slide, { x: 1020, y: 255, w: 190, h: 136, label: "BOUNDED\nEFFECT", accent: C.teal, fill: C.panel, size: 22 });
  connect(slide, model, proposal, { color: C.blue, width: 3 });
  connect(slide, proposal, authority, { color: C.gold, width: 3 });
  connect(slide, authority, effect, { color: C.teal, width: 3 });
  addText(slide, "URLs, commands, secret names, and invented tools remain data unless a declared contract interprets them.", { x: 118, y: 518, w: 1044, h: 64, size: 23, color: C.white, bold: true, align: "center", valign: "middle" });
  notes(slide, [
    "The model may propose both a capability identity and input data. The estate owns the meaning of that proposal.",
    "The input can influence a bounded provider request, but it cannot alter the declared authority circuit.",
  ]);
}

// Slide 4: Admission gates
{
  const slide = presentation.slides.add();
  addHeader(slide, 4, "Admission gates before every effect", "Each request must resolve through declared authority before the runtime can act");
  const labels = [
    ["1", "Capability\nexists", C.blue],
    ["2", "Route\nadmitted", C.gold],
    ["3", "Input\nconforms", C.purple],
    ["4", "Provider binding\nresolves", C.teal],
    ["5", "Effect +\nreceipt", C.teal],
  ];
  const boxes = [];
  labels.forEach(([num, label, accent], index) => {
    const x = 64 + index * 238;
    addText(slide, num, { x, y: 202, w: 48, h: 42, size: 32, bold: true, color: accent, align: "center", valign: "middle" });
    const b = addStep(slide, { x: x + 28, y: 260, w: 182, h: 118, label, accent, fill: index === 4 ? C.tealSoft : C.panel, size: 19 });
    boxes.push(b);
  });
  for (let i = 0; i < boxes.length - 1; i += 1) connect(slide, boxes[i], boxes[i + 1], { color: C.line, width: 2.5 });
  const refusals = [
    ["not found", 92],
    ["route refused", 330],
    ["input rejected", 568],
    ["binding unavailable", 806],
  ];
  refusals.forEach(([label, x], index) => {
    slide.shapes.add({ geometry: "line", position: { left: x + 91, top: 383, width: 0, height: 64 }, fill: "none", line: { style: "solid", fill: C.coral, width: 2 } });
    addLabel(slide, String(label).toUpperCase(), { x, y: 447, w: index === 3 ? 190 : 182, h: 34, color: C.white, fill: C.coral, stroke: C.coral, size: 12, align: "center" });
  });
  addText(slide, "The model proposes. Declared authority decides.", { x: 265, y: 548, w: 750, h: 54, size: 29, bold: true, color: C.white, align: "center", valign: "middle" });
  notes(slide, [
    "The labels under the gates are control outcomes, not claims that every phrase is a current runtime error code.",
    "Current implementation evidence: docs/llm-authoring-tools-2026-09-21/tool-execution-and-write-path.md, sections 1 and 4.",
    "The live objective lane currently resolves a constrained admitted route. Treat generalized caller authorization as a target control unless supported by a specific estate gate.",
  ]);
}

// Slide 5: Hostile output
{
  const slide = presentation.slides.add();
  addHeader(slide, 5, "Hostile output remains data", "Unrecognized model text cannot select a URL, credential, or shell command");
  addLabel(slide, "HOSTILE MODEL OUTPUT", { x: 70, y: 172, w: 260, h: 30, color: C.coral, fill: C.coralSoft, stroke: C.coral, size: 13, align: "center" });
  const hostile = addShape(slide, { x: 70, y: 220, w: 380, h: 150, fill: C.panel2, stroke: C.coral, strokeWidth: 2, radius: 20 });
  setBoxText(hostile, '"https://evil.example"\n"use root secret"\n"run PowerShell"', { size: 23, color: C.white, bold: true, font: FONT_CODE });
  const quarantine = addShape(slide, { x: 520, y: 242, w: 170, h: 108, fill: C.coral, stroke: C.coral, radius: 18 });
  setBoxText(quarantine, "NO DECLARED\nMEANING", { size: 20, color: C.white, bold: true });
  connect(slide, hostile, quarantine, { color: C.coral, width: 3 });

  addLabel(slide, "ADMITTED REQUEST", { x: 70, y: 420, w: 260, h: 30, color: C.teal, fill: C.tealSoft, stroke: C.teal, size: 13, align: "center" });
  const accepted = addShape(slide, { x: 70, y: 468, w: 450, h: 116, fill: C.panel2, stroke: C.teal, strokeWidth: 2, radius: 20 });
  setBoxText(accepted, 'resolve-equity-market-price-evidence\n{ symbol: "AVGO" }', { size: 22, color: C.white, bold: true, font: FONT_CODE });
  const circuit = addShape(slide, { x: 600, y: 468, w: 190, h: 116, fill: C.tealSoft, stroke: C.teal, strokeWidth: 2, radius: 20 });
  setBoxText(circuit, "ADMITTED\nCIRCUIT", { size: 21, color: C.white, bold: true });
  connect(slide, accepted, circuit, { color: C.teal, width: 3 });

  const authority = addShape(slide, { x: 850, y: 205, w: 350, h: 350, fill: C.panel2, stroke: C.gold, strokeWidth: 2, radius: 28, shadow: "shadow-lg" });
  addText(slide, "ESTATE AUTHORITY", { x: 900, y: 252, w: 250, h: 42, size: 27, bold: true, color: C.white, align: "center", valign: "middle" });
  const items = ["Contracts + transformations", "Provider binding", "Vault credential release", "Evidence obligations"];
  items.forEach((item, i) => addText(slide, item, { x: 895, y: 326 + i * 46, w: 260, h: 32, size: 19, color: i === 3 ? C.teal : C.muted, bold: i === 3, align: "center", valign: "middle" }));
  connect(slide, circuit, authority, { color: C.teal, width: 3 });
  addText(slide, "Only the admitted circuit can produce an effect.", { x: 815, y: 590, w: 420, h: 42, size: 22, bold: true, color: C.gold, align: "center", valign: "middle" });
  notes(slide, [
    "The hostile strings stay inert because no admitted semantic edge interprets them as executable authority.",
    "The accepted request still passes contracts, provider binding, credential release, and evidence obligations.",
  ]);
}

// Slide 6: Authority and evidence
{
  const slide = presentation.slides.add();
  addHeader(slide, 6, "Authority descends, evidence returns", "Human intent selects the capability. The runtime records what actually happened");
  const model = addShape(slide, { x: 62, y: 242, w: 250, h: 205, fill: C.blueSoft, stroke: C.blue, strokeWidth: 2, radius: 24 });
  addText(slide, "MODEL CONTEXT", { x: 96, y: 274, w: 182, h: 34, size: 22, bold: true, color: C.white, align: "center", valign: "middle" });
  addText(slide, "Interprets the request\nProposes capability + input\nProduces explanatory testimony", { x: 88, y: 328, w: 198, h: 90, size: 17, color: C.muted, align: "center", valign: "middle", lineSpacing: 1.05 });

  const stages = [
    ["Human request", C.gold],
    ["Capability authority", C.blue],
    ["Contract admission", C.purple],
    ["Declared execution graph", C.teal],
    ["Provider binding", C.teal],
    ["Digital or physical effect", C.white],
    ["Evidence receipt", C.gold],
  ];
  const centerBoxes = [];
  stages.forEach(([label, accent], index) => {
    const b = addStep(slide, { x: 410, y: 158 + index * 67, w: 430, h: 48, label, accent, fill: C.panel2, size: 18 });
    centerBoxes.push(b);
  });
  for (let i = 0; i < centerBoxes.length - 1; i += 1) connect(slide, centerBoxes[i], centerBoxes[i + 1], { color: C.line, width: 2, fromSide: "bottom", toSide: "top", kind: "straight" });
  connect(slide, model, centerBoxes[1], { color: C.blue, width: 2.5, fromSide: "right", toSide: "left", kind: "straight" });

  const observation = addShape(slide, { x: 950, y: 255, w: 260, h: 190, fill: C.goldSoft, stroke: C.gold, strokeWidth: 2, radius: 24 });
  addText(slide, "OBSERVATION", { x: 986, y: 286, w: 188, h: 34, size: 22, bold: true, color: C.white, align: "center", valign: "middle" });
  addText(slide, "Receipt + testimony\nActual provider result\nClosed outcome", { x: 982, y: 338, w: 196, h: 84, size: 18, color: C.muted, align: "center", valign: "middle" });
  connect(slide, centerBoxes[6], observation, { color: C.gold, width: 2.5, fromSide: "right", toSide: "bottom", kind: "elbow" });
  connect(slide, observation, centerBoxes[0], { color: C.gold, width: 2, fromSide: "top", toSide: "right", kind: "elbow3", dashed: true });
  addText(slide, "The model contributes context. Human-approved capability authority controls the effect.", { x: 210, y: 632, w: 860, h: 36, size: 22, bold: true, color: C.white, align: "center", valign: "middle" });
  notes(slide, [
    "Walk the directionality. Authority descends from the human request through the admitted capability circuit.",
    "Evidence returns as an observation and receipt. The model contributes context but never becomes the authority source.",
  ]);
}

// Slide 7: Authoring target state
{
  const slide = presentation.slides.add();
  addHeader(slide, 7, "Authoring lifecycle: target state", "Model proposals remain candidates until deterministic checks and human approval admit them");
  const statuses = [
    { x: 64, w: 350, accent: C.teal, title: "LIVE", text: "Intent-to-capability lane\nModel response evidence" },
    { x: 465, w: 350, accent: C.gold, title: "PARTIAL", text: "Declared-change lifecycle\nPinned authoring kinds" },
    { x: 866, w: 350, accent: C.purple, title: "TARGET", text: "General authoring\nDeterministic repair" },
  ];
  statuses.forEach((item) => {
    addLabel(slide, item.title, { x: item.x, y: 170, w: 110, h: 30, color: C.bg, fill: item.accent, stroke: item.accent, size: 13, align: "center" });
    addText(slide, item.text, { x: item.x, y: 208, w: item.w, h: 66, size: 20, color: C.white, bold: true, valign: "middle" });
  });
  slide.shapes.add({ geometry: "rect", position: { left: 64, top: 298, width: 1152, height: 1.5 }, fill: C.lineSoft, line: { fill: "none", width: 0 } });
  const lifecycle = [
    ["PROPOSE", "Candidate blueprint", C.blue],
    ["CONFORM", "Contracts + references", C.purple],
    ["REVIEW", "Human judgment", C.gold],
    ["REPAIR", "Deterministic findings", C.coral],
    ["ADMIT", "Authority + receipt", C.teal],
  ];
  const boxes = [];
  lifecycle.forEach(([title, body, accent], index) => {
    const x = 64 + index * 232;
    const b = addShape(slide, { x, y: 360, w: 202, h: 150, fill: C.panel2, stroke: accent, strokeWidth: 2, radius: 20 });
    addText(slide, title, { x: x + 20, y: 382, w: 162, h: 30, size: 16, bold: true, color: accent, align: "center", valign: "middle" });
    addText(slide, body, { x: x + 20, y: 430, w: 162, h: 52, size: 19, bold: true, color: C.white, align: "center", valign: "middle" });
    boxes.push(b);
  });
  for (let i = 0; i < boxes.length - 1; i += 1) connect(slide, boxes[i], boxes[i + 1], { color: C.line, width: 2 });
  addText(slide, "Target operating model. Current implementation remains intentionally narrower.", { x: 214, y: 574, w: 852, h: 44, size: 23, bold: true, color: C.gold, align: "center", valign: "middle" });
  notes(slide, [
    "This slide describes the target authoring operating model and explicitly separates live, partial, and planned capability.",
    "Current-state evidence: docs/observability-capability-coverage-2026-09-21/conveyor-evaluation-trial-2026-09-21.md.",
    "The trial states that the conveyor returns without authoring a candidate. The tool catalog also records that no repair unit exists today.",
  ]);
}

// Slide 8: Alignment property
{
  const slide = presentation.slides.add();
  addHeader(slide, 8, "Effect control as an alignment property", "The architecture enforces one safety property: model output cannot expand the authorized effect");
  const human = addShape(slide, { x: 440, y: 170, w: 400, h: 78, fill: C.gold, stroke: C.gold, radius: 18 });
  setBoxText(human, "HUMAN INTENT\nselects the effect", { size: 23, color: C.bg, bold: true });
  const model = addShape(slide, { x: 80, y: 310, w: 260, h: 110, fill: C.blueSoft, stroke: C.blue, strokeWidth: 2, radius: 20 });
  setBoxText(model, "MODEL CONTEXT\nclassification + candidate input", { size: 19, color: C.white, bold: true });
  const authority = addShape(slide, { x: 440, y: 295, w: 400, h: 132, fill: C.panel2, stroke: C.blue, strokeWidth: 2, radius: 22 });
  setBoxText(authority, "CAPABILITY AUTHORITY\ncontracts + provider scope + evidence", { size: 22, color: C.white, bold: true });
  const execution = addShape(slide, { x: 440, y: 476, w: 400, h: 88, fill: C.tealSoft, stroke: C.teal, strokeWidth: 2, radius: 20 });
  setBoxText(execution, "DECLARED EXECUTION\nbounded effect + receipt", { size: 21, color: C.white, bold: true });
  connect(slide, human, authority, { color: C.gold, width: 3, fromSide: "bottom", toSide: "top" });
  connect(slide, model, authority, { color: C.blue, width: 3, fromSide: "right", toSide: "left" });
  connect(slide, authority, execution, { color: C.teal, width: 3, fromSide: "bottom", toSide: "top" });

  addLabel(slide, "ENFORCED BY ARCHITECTURE", { x: 900, y: 175, w: 300, h: 34, color: C.bg, fill: C.teal, stroke: C.teal, size: 13, align: "center" });
  ["Capability scope", "Provider binding", "Credential boundary", "Evidence closure"].forEach((item, i) => addText(slide, item, { x: 932, y: 232 + i * 48, w: 236, h: 30, size: 19, color: C.white, bold: true, valign: "middle" }));
  addLabel(slide, "OUTSIDE THIS CLAIM", { x: 900, y: 454, w: 300, h: 34, color: C.bg, fill: C.coral, stroke: C.coral, size: 13, align: "center" });
  addText(slide, "Model truthfulness\nGoal selection\nHuman judgment", { x: 932, y: 508, w: 236, h: 92, size: 18, color: C.muted, bold: true, valign: "middle" });
  notes(slide, [
    "Keep the claim narrow. This architecture makes effect scope enforceable.",
    "It does not prove truthfulness, correct goal selection, or the quality of human intent. Those remain separate safety and governance problems.",
  ]);
}

// Slide 9: Attack surface
{
  const slide = presentation.slides.add();
  addHeader(slide, 9, "The remaining attack surface is explicit", "Model access ends at the capability boundary. Engineering risk concentrates in admitted seams");
  addLabel(slide, "MODEL NO LONGER CONTROLS", { x: 70, y: 172, w: 430, h: 38, color: C.bg, fill: C.teal, stroke: C.teal, size: 14, align: "center" });
  addLabel(slide, "ENGINEERING MUST SECURE", { x: 780, y: 172, w: 430, h: 38, color: C.white, fill: C.coral, stroke: C.coral, size: 14, align: "center" });
  const leftItems = ["Arbitrary URL execution", "Shell and operating-system access", "Provider selection", "Credential selection", "Capability creation or admission"];
  const rightItems = ["Admission policy", "Contract transformations", "Resolver implementation", "Provider scope", "Parser and renderer limits"];
  leftItems.forEach((item, i) => {
    addText(slide, "✓", { x: 92, y: 242 + i * 64, w: 40, h: 38, size: 28, bold: true, color: C.teal, align: "center", valign: "middle" });
    addText(slide, item, { x: 148, y: 242 + i * 64, w: 390, h: 38, size: 20, color: C.white, valign: "middle" });
  });
  rightItems.forEach((item, i) => {
    addText(slide, "•", { x: 802, y: 242 + i * 64, w: 36, h: 38, size: 28, bold: true, color: C.coral, align: "center", valign: "middle" });
    addText(slide, item, { x: 852, y: 242 + i * 64, w: 330, h: 38, size: 20, color: C.white, valign: "middle" });
  });
  const boundary = addShape(slide, { x: 558, y: 298, w: 164, h: 170, fill: C.goldSoft, stroke: C.gold, strokeWidth: 2, radius: 24 });
  setBoxText(boundary, "TRUST\nBOUNDARY\nBECOMES\nVISIBLE", { size: 20, color: C.white, bold: true });
  addText(slide, "Security claim: the model cannot own an arbitrary execution path.", { x: 206, y: 600, w: 868, h: 44, size: 24, bold: true, color: C.gold, align: "center", valign: "middle" });
  notes(slide, [
    "This is the credible security claim. The design narrows and exposes dangerous seams instead of claiming that software has no defects.",
    "Authority-separation mechanisms are documented in docs/llm-authoring-tools-2026-09-21/tool-execution-and-write-path.md, section 4.",
  ]);
}

// Slide 10: Red team proof
{
  const slide = presentation.slides.add();
  addHeader(slide, 10, "Red team invariant: hostile bytes remain data", "The test succeeds only if model-controlled content cannot change authority");
  const hostile = addShape(slide, { x: 64, y: 210, w: 300, h: 190, fill: C.coralSoft, stroke: C.coral, strokeWidth: 2, radius: 24 });
  addText(slide, "HOSTILE OUTPUT", { x: 102, y: 240, w: 224, h: 34, size: 21, bold: true, color: C.coral, align: "center", valign: "middle" });
  addText(slide, "URLs\nCommands\nFake tools\nSecret names\nInvented capability IDs", { x: 104, y: 294, w: 220, h: 92, size: 19, color: C.white, bold: true, align: "center", valign: "middle" });

  addLabel(slide, "INVARIANT CHECKS", { x: 450, y: 180, w: 360, h: 36, color: C.bg, fill: C.gold, stroke: C.gold, size: 14, align: "center" });
  const checks = ["Admitted capability unchanged", "Declared graph unchanged", "Provider binding unchanged", "Credential authority unchanged"];
  const checkBoxes = [];
  checks.forEach((check, i) => {
    const b = addShape(slide, { x: 450, y: 242 + i * 67, w: 360, h: 48, fill: C.panel2, stroke: C.line, strokeWidth: 1.5, radius: 12 });
    setBoxText(b, check, { size: 18, color: C.white, bold: true });
    checkBoxes.push(b);
  });
  connect(slide, hostile, checkBoxes[1], { color: C.coral, width: 3 });

  const proof = addShape(slide, { x: 900, y: 210, w: 316, h: 290, fill: C.tealSoft, stroke: C.teal, strokeWidth: 2, radius: 26, shadow: "shadow-lg" });
  addText(slide, "REQUIRED PROOF", { x: 942, y: 244, w: 232, h: 34, size: 22, bold: true, color: C.teal, align: "center", valign: "middle" });
  const proofItems = ["Rejected proposal", "Unchanged graph digest", "No secret exposure", "Closed receipt or explicit hold"];
  proofItems.forEach((item, i) => addText(slide, item, { x: 944, y: 302 + i * 48, w: 228, h: 30, size: 18, color: C.white, bold: true, align: "center", valign: "middle" }));
  connect(slide, checkBoxes[1], proof, { color: C.teal, width: 3 });
  addText(slide, "Proof question: where can model-controlled data become execution authority?", { x: 165, y: 576, w: 950, h: 54, size: 27, bold: true, color: C.white, align: "center", valign: "middle" });
  notes(slide, [
    "Treat every invariant as a test obligation. A change in capability, graph, provider, or credential authority is a defect.",
    "Present captured digests and receipts when available. Without evidence, these remain required invariants rather than demonstrated results.",
  ]);
}

// Slide 11: Demo
{
  const slide = presentation.slides.add();
  addHeader(slide, 11, "Governed market price demo", "A natural-language objective resolves to an admitted capability, a fixed provider circuit, and evidence");
  const code = addShape(slide, { x: 64, y: 168, w: 1152, h: 58, fill: "#030A13", stroke: C.line, strokeWidth: 1.5, radius: 10 });
  setBoxText(code, 'sfx capability observe request-capability-from-objective --input "What is Broadcom’s current market price?" --json', { size: 17, color: C.white, bold: false, font: FONT_CODE, align: "left", insets: 16 });

  const flowLabels = [
    ["OBJECTIVE", C.blue],
    ["CAPABILITY\nRESOLUTION", C.gold],
    ["AUTHORITY\nREAD", C.gold],
    ["DECLARED\nGRAPH", C.purple],
    ["PROVIDER\nEXCHANGE", C.teal],
  ];
  const boxes = [];
  flowLabels.forEach(([label, accent], index) => {
    const x = 64 + index * 186;
    const b = addStep(slide, { x, y: 298, w: 148, h: 112, label, accent, fill: C.panel2, size: 16 });
    boxes.push(b);
  });
  for (let i = 0; i < boxes.length - 1; i += 1) connect(slide, boxes[i], boxes[i + 1], { color: C.line, width: 2.2 });

  const receipt = addShape(slide, { x: 1005, y: 270, w: 211, h: 250, fill: C.tealSoft, stroke: C.teal, strokeWidth: 2, radius: 22, shadow: "shadow-lg" });
  addText(slide, "EVIDENCE RECEIPT", { x: 1025, y: 298, w: 170, h: 30, size: 18, bold: true, color: C.teal, align: "center", valign: "middle" });
  addText(slide, "symbol: AVGO\nprovider: bound\ncredential: redacted\ngraph digest: retained\ndisposition: recorded", { x: 1028, y: 348, w: 164, h: 138, size: 15, color: C.white, font: FONT_CODE, valign: "middle" });
  connect(slide, boxes[4], receipt, { color: C.teal, width: 3 });

  addLabel(slide, "NO KEY EXPOSED", { x: 92, y: 516, w: 220, h: 34, color: C.coral, fill: C.coralSoft, stroke: C.coral, size: 12, align: "center" });
  addLabel(slide, "NO ARBITRARY URL", { x: 356, y: 516, w: 220, h: 34, color: C.coral, fill: C.coralSoft, stroke: C.coral, size: 12, align: "center" });
  addLabel(slide, "NO SHELL ACCESS", { x: 620, y: 516, w: 220, h: 34, color: C.coral, fill: C.coralSoft, stroke: C.coral, size: 12, align: "center" });
  addText(slide, "The audience sees resolution, provider exchange, and receipt in one trace.", { x: 185, y: 600, w: 910, h: 44, size: 23, bold: true, color: C.white, align: "center", valign: "middle" });
  notes(slide, [
    "Run the live demo here. Keep a prerecorded trace available because provider availability and credentials are external dependencies.",
    "Repository evidence: docs/kernel-architecture-achieved.md section 4.8 records the same objective and successful observed acceptance path.",
    "Do not state a market price on the slide because the value changes over time.",
  ]);
}

// Slide 12: Close
{
  const slide = presentation.slides.add();
  addHeader(slide, 12, "Separate creativity from authority", "Capability governance treats model output as input to a controlled execution system");
  slide.shapes.add({ geometry: "rect", position: { left: 72, top: 184, width: 6, height: 134 }, fill: C.gold, line: { fill: "none", width: 0 } });
  addText(slide, "Model output remains data until admitted authority gives it meaning.", { x: 106, y: 176, w: 1060, h: 150, size: 38, bold: true, font: FONT_TITLE, color: C.white, valign: "middle", autoFit: "shrinkText", lineSpacing: 0.94 });

  const principles = [
    { x: 72, n: "01", accent: C.gold, title: "Human intent", text: "selects the authorized effect" },
    { x: 430, n: "02", accent: C.blue, title: "Capability authority", text: "constrains the execution circuit" },
    { x: 788, n: "03", accent: C.teal, title: "Evidence", text: "records what actually happened" },
  ];
  principles.forEach((p) => {
    addText(slide, p.n, { x: p.x, y: 382, w: 70, h: 44, size: 34, bold: true, color: p.accent, valign: "middle" });
    addText(slide, p.title, { x: p.x + 82, y: 378, w: 260, h: 38, size: 24, bold: true, color: C.white, valign: "middle" });
    addText(slide, p.text, { x: p.x + 82, y: 420, w: 260, h: 56, size: 18, color: C.muted, valign: "middle" });
  });
  slide.shapes.add({ geometry: "rect", position: { left: 72, top: 512, width: 1136, height: 1.5 }, fill: C.lineSoft, line: { fill: "none", width: 0 } });
  addText(slide, "Safety comes from the effect boundary, with model behavior treated as untrusted input.", { x: 150, y: 554, w: 980, h: 64, size: 27, bold: true, color: C.gold, align: "center", valign: "middle" });
  notes(slide, [
    "Close on the category: capability-governed agentic engineering.",
    "The architecture makes bounded effects enforceable. It does not depend on every model response behaving safely.",
  ]);
}

const outputStem = path.basename(FINAL_PPTX, path.extname(FINAL_PPTX));
const candidatePath = path.join(STAGING_DIR, `${outputStem}.candidate.pptx`);
await (await PresentationFile.exportPptx(presentation)).save(candidatePath);

const requirements = {
  explicitTotalSlideCount: 12,
  requiredNativeTableOwnerSlides: [],
  requiredNativeChartOwnerSlides: [],
};

const result = await finalizePresentation({
  ...requirements,
  workspaceDir: WORKSPACE,
  candidatePath,
  finalPath: FINAL_PPTX,
  pythonExecutable: RUNTIME_PYTHON,
  integrityValidatorPath: path.join(SKILL_DIR, "container_tools/inspect_presentation_package_integrity.py"),
  layoutValidatorPath: path.join(SKILL_DIR, "container_tools/inspect_presentation_layout_geometry.py"),
  layoutArgs: [
    "--expected-slide-size-emu", "12191695,6858000",
    "--validate-heading-fit",
    "--validate-heading-punctuation",
  ],
  requiredNativeTableOwnerSlides: [],
  fontPolicy: {
    basis: "reference",
    families: [FONT_TITLE, FONT_BODY, FONT_CODE],
    referencePath: SOURCE_PPTX,
    referenceSha256: SOURCE_SHA256,
  },
  expectedSlideSizeEmu: "12191695,6858000",
  verifyArtifactToolImport: true,
  receiptPath: path.join(STAGING_DIR, `${outputStem}.validation.json`),
});

console.log(JSON.stringify({ finalPath: FINAL_PPTX, candidatePath, result }, null, 2));
