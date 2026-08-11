import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import mammoth from "mammoth";
import { canonicalDigest } from "../proof/canonical-ui-authority.js";
import { sha256 } from "../../primitives/sha256.js";
import type { JsonRecord } from "../../consumer-projection/model/consumer-workspace-facts.js";

const pdf = createRequire(import.meta.url)("pdf-parse/lib/pdf-parse.js") as (value: Buffer) => Promise<{ readonly text: string }>;

interface SourceBinding { readonly role: string; readonly stateId: string; }
interface ResolutionOperation {
  readonly authorityRef: string;
  readonly authorityDigest: string;
  readonly recipeId: string;
  readonly sourceBindings: readonly SourceBinding[];
}

interface DocumentPayload {
  readonly fileName: string;
  readonly mediaType: string;
  readonly contentBase64: string;
}

interface SemanticBlock { readonly role: "normal" | "section" | "company" | "role" | "bullet"; readonly text: string; }

function records(value: unknown): readonly JsonRecord[] { return Array.isArray(value) ? value as readonly JsonRecord[] : []; }
function text(value: unknown): string { return typeof value === "string" ? value.trim() : ""; }
function normalizedLines(value: string): string[] { return value.split(/\r?\n/u).map((line) => line.replace(/\s+/gu, " ").trim()).filter(Boolean); }
function escapePattern(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"); }
function slug(value: string): string {
  return value.normalize("NFKD").replace(/[^A-Za-z0-9]+/gu, "-").replace(/^-|-$/gu, "").toLowerCase().slice(0, 60) || "record";
}
function decodeHtml(value: string): string {
  return value.replace(/<br\s*\/?\s*>/giu, "\n").replace(/<[^>]+>/gu, "")
    .replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">")
    .replaceAll("&quot;", "\"").replaceAll("&#39;", "'").replace(/&nbsp;/giu, " ").replace(/\s+/gu, " ").trim();
}
function findProfile(authority: JsonRecord, profileId: unknown): JsonRecord {
  const profile = records(authority.profiles).find((candidate) => candidate.profileId === profileId);
  if (!profile) throw new Error(`Input resolution profile '${String(profileId)}' is not declared.`);
  return profile;
}

function parseDocumentPayload(value: unknown): DocumentPayload {
  let candidate: unknown = value;
  if (typeof candidate === "string") {
    try { candidate = JSON.parse(candidate); } catch { throw new Error("Choose a candidate DOCX or PDF before importing."); }
  }
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) throw new Error("Candidate document selection is invalid.");
  const record = candidate as JsonRecord;
  if (![record.fileName, record.mediaType, record.contentBase64].every((entry) => typeof entry === "string" && entry.length > 0)) {
    throw new Error("Candidate document selection is missing its name, media type, or content.");
  }
  return record as unknown as DocumentPayload;
}

function styles(profile: JsonRecord, name: string): string[] {
  const source = profile.styleRoles as JsonRecord | undefined;
  return Array.isArray(source?.[name]) ? (source[name] as unknown[]).map(String) : [];
}

function blocksFromHtml(html: string): SemanticBlock[] {
  const result: SemanticBlock[] = [];
  const pattern = /<(p|h[1-6])([^>]*)>([\s\S]*?)<\/\1>/giu;
  for (const match of html.matchAll(pattern)) {
    const value = decodeHtml(match[3] ?? "");
    if (!value) continue;
    const className = /class=["']([^"']+)["']/iu.exec(match[2] ?? "")?.[1] ?? "";
    const role = className.includes("sda-section") ? "section" : className.includes("sda-company") ? "company"
      : className.includes("sda-role") ? "role" : className.includes("sda-bullet") ? "bullet" : "normal";
    result.push({ role, text: value.replace(/^\s*[•·]\s*/u, "") });
  }
  return result;
}

function blocksFromPlainText(raw: string, profile: JsonRecord): SemanticBlock[] {
  const headings = (Array.isArray(profile.sectionHeadings) ? profile.sectionHeadings : []).map((value) => String(value).toUpperCase());
  const lines = normalizedLines(raw).filter((line) => !/^.+\|.+\|\s*\d+$/u.test(line));
  const yearRange = /(?:19|20)\d{2}\s*[-–]\s*(?:present|(?:19|20)\d{2})\s*$/iu;
  const classified = lines.map((line, index): SemanticBlock => {
    const upper = line.toUpperCase();
    if (headings.includes(upper)) return { role: "section", text: line };
    if (/^[•·]\s*/u.test(line)) return { role: "bullet", text: line.replace(/^[•·]\s*/u, "") };
    if (yearRange.test(line)) return { role: "role", text: line };
    const next = lines[index + 1] ?? "";
    if (yearRange.test(next)) return { role: "company", text: line };
    return { role: "normal", text: line };
  });
  const result: SemanticBlock[] = [];
  for (const block of classified) {
    const prior = result.at(-1);
    if (block.role === "normal" && prior?.role === "bullet") result[result.length - 1] = { role: "bullet", text: `${prior.text} ${block.text}` };
    else result.push(block);
  }
  return result;
}

async function extractBlocks(payload: DocumentPayload, profile: JsonRecord): Promise<{ readonly blocks: readonly SemanticBlock[]; readonly bytes: Buffer }> {
  const bytes = Buffer.from(payload.contentBase64, "base64");
  if (bytes.length === 0 || bytes.length > 12 * 1024 * 1024) throw new Error("Candidate document must contain between 1 byte and 12 MB.");
  const mediaType = payload.mediaType.toLowerCase();
  if (mediaType.includes("wordprocessingml") || payload.fileName.toLowerCase().endsWith(".docx")) {
    const styleMap = [
      ...styles(profile, "section").map((name) => `p[style-name='${name.replaceAll("'", "\\'")}'] => p.sda-section:fresh`),
      ...styles(profile, "company").map((name) => `p[style-name='${name.replaceAll("'", "\\'")}'] => p.sda-company:fresh`),
      ...styles(profile, "role").map((name) => `p[style-name='${name.replaceAll("'", "\\'")}'] => p.sda-role:fresh`),
      ...styles(profile, "bullet").map((name) => `p[style-name='${name.replaceAll("'", "\\'")}'] => p.sda-bullet:fresh`)
    ];
    const converted = await mammoth.convertToHtml({ buffer: bytes }, { styleMap, includeDefaultStyleMap: true });
    const convertedBlocks = blocksFromHtml(converted.value);
    return { blocks: convertedBlocks.length > 0 ? convertedBlocks : blocksFromPlainText((await mammoth.extractRawText({ buffer: bytes })).value, profile), bytes };
  }
  if (mediaType === "application/pdf" || payload.fileName.toLowerCase().endsWith(".pdf")) {
    const result = await pdf(bytes);
    return { blocks: blocksFromPlainText(result.text, profile), bytes };
  }
  if (mediaType.startsWith("text/") || payload.fileName.toLowerCase().endsWith(".txt")) {
    return { blocks: blocksFromPlainText(bytes.toString("utf8"), profile), bytes };
  }
  throw new Error(`Unsupported candidate document type '${payload.mediaType}'. Choose a DOCX or PDF.`);
}

function detectSkills(statement: string, vocabulary: readonly unknown[]): string[] {
  const found: string[] = [];
  for (const candidate of vocabulary.map(String)) {
    const pattern = new RegExp(`(^|[^A-Za-z0-9+#.])${escapePattern(candidate)}($|[^A-Za-z0-9+#.])`, "iu");
    if (pattern.test(statement) && !found.includes(candidate)) found.push(candidate);
  }
  return found;
}

async function extractEvidenceDocument(value: unknown, profile: JsonRecord): Promise<JsonRecord> {
  const payload = parseDocumentPayload(value);
  const { blocks, bytes } = await extractBlocks(payload, profile);
  const firstSection = Math.max(0, blocks.findIndex((block) => block.role === "section"));
  const header = blocks.slice(0, firstSection < 1 ? 3 : firstSection).filter((block) => block.role === "normal").map((block) => block.text);
  const email = header.map((line) => /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/iu.exec(line)?.[0]).find(Boolean) ?? "";
  const phone = header.map((line) => /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/u.exec(line)?.[0]).find(Boolean) ?? "";
  const vocabulary = Array.isArray(profile.skillVocabulary) ? profile.skillVocabulary : [];
  const evidence: JsonRecord[] = [];
  let inExperience = false;
  let organization = "Imported experience";
  let role = header[1] ?? "Professional experience";
  let start = "";
  let end = "";
  let index = 0;
  const experienceHeadings = (Array.isArray(profile.experienceSectionHeadings) ? profile.experienceSectionHeadings : []).map((item) => String(item).toUpperCase());
  for (const block of blocks) {
    if (block.role === "section") { inExperience = experienceHeadings.includes(block.text.toUpperCase()); continue; }
    if (!inExperience) continue;
    if (block.role === "company") { organization = block.text; continue; }
    if (block.role === "role") {
      const range = /((?:19|20)\d{2})\s*[-–]\s*(present|(?:19|20)\d{2})\s*$/iu.exec(block.text);
      start = range?.[1] ?? ""; end = range?.[2]?.toLowerCase() === "present" ? "present" : range?.[2] ?? "";
      role = range ? block.text.slice(0, range.index).trim() : block.text;
      continue;
    }
    if (block.role !== "bullet") continue;
    const statement = block.text.replace(/^\s*[•·]\s*/u, "").trim();
    if (!statement) continue;
    index += 1;
    evidence.push({ evidenceId: `evidence-${String(index).padStart(3, "0")}-${slug(statement)}`, organization, role, statement,
      skills: detectSkills(statement, vocabulary), ...(start ? { start } : {}), ...(end ? { end } : {}) });
  }
  if (evidence.length === 0) throw new Error("No experience evidence could be resolved from the selected document. Review the document structure or choose another file.");
  return {
    candidate: { name: header[0] ?? path.parse(payload.fileName).name, headline: header[1] ?? "", ...(email ? { email } : {}), ...(phone ? { phone } : {}) },
    source: `document-import.v1:${sha256(bytes)}`,
    experiences: evidence
  };
}

function stripHtml(value: string): string {
  return value.replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ").replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ")
    .replace(/<\/(?:p|div|li|h[1-6]|section|article)>/giu, "\n").replace(/<li\b[^>]*>/giu, "\n• ").replace(/<br\s*\/?>/giu, "\n")
    .replace(/<[^>]+>/gu, " ").replaceAll("&amp;", "&").replaceAll("&nbsp;", " ").replace(/\r/gu, "");
}

async function resolveOpportunitySource(urlValue: unknown, descriptionValue: unknown): Promise<{ readonly source: string; readonly text: string }> {
  const supplied = text(descriptionValue);
  const sourceUrl = text(urlValue);
  if (supplied.length >= 20) return { source: sourceUrl || "pasted-job-description", text: supplied };
  if (!sourceUrl) throw new Error("Paste a job description or provide an HTTP(S) job URL before importing.");
  let parsed: URL;
  try { parsed = new URL(sourceUrl); } catch { throw new Error("The target opportunity URL is invalid."); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error("The target opportunity URL must use HTTP or HTTPS.");
  const response = await fetch(parsed, { headers: { "user-agent": "SDA-Input-Resolution/1.0", accept: "text/html,text/plain;q=0.9" }, redirect: "follow" });
  if (!response.ok) throw new Error(`The target opportunity URL returned HTTP ${response.status}. Paste the job description instead.`);
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > 4 * 1024 * 1024) throw new Error("The target opportunity response exceeds 4 MB.");
  const raw = await response.text();
  return { source: parsed.toString(), text: stripHtml(raw) };
}

async function extractRequirementSource(urlValue: unknown, descriptionValue: unknown, profile: JsonRecord): Promise<JsonRecord> {
  const resolved = await resolveOpportunitySource(urlValue, descriptionValue);
  const lines = normalizedLines(resolved.text).filter((line) => line.length >= 2);
  const titleMatch = /^(?:job\s+title|position|role)\s*[:\-]\s*(.+)$/imu.exec(resolved.text);
  const organizationMatch = /^(?:company|organization|employer)\s*[:\-]\s*(.+)$/imu.exec(resolved.text);
  const title = titleMatch?.[1]?.trim() || lines.find((line) => line.length <= 100 && !/^(?:about|overview|summary|company|organization)\b/iu.test(line)) || "Imported opportunity";
  const organization = organizationMatch?.[1]?.trim() || (resolved.source.startsWith("http") ? new URL(resolved.source).hostname.replace(/^www\./u, "") : "Imported organization");
  const headingTerms = (Array.isArray(profile.requirementSectionHeadings) ? profile.requirementSectionHeadings : []).map((value) => String(value).toLowerCase());
  const candidateLines: string[] = [];
  let inRequirements = false;
  for (const line of lines) {
    const normalized = line.replace(/:$/u, "").toLowerCase();
    const heading = line.length <= 80 && headingTerms.some((term) =>
      normalized === term || normalized.startsWith(`${term} `) || normalized.endsWith(` ${term}`));
    if (heading) { inRequirements = true; continue; }
    const bullet = /^[•*\-]\s+/u.test(line);
    if ((inRequirements && line.length >= 12) || bullet) candidateLines.push(line.replace(/^[•*\-]\s+/u, ""));
  }
  if (candidateLines.length === 0) {
    for (const sentence of resolved.text.split(/(?<=[.!?])\s+/u).map((value) => value.replace(/\s+/gu, " ").trim())) {
      if (sentence.length >= 25 && sentence.length <= 360) candidateLines.push(sentence);
      if (candidateLines.length >= 12) break;
    }
  }
  const unique = [...new Set(candidateLines.filter((line) => line !== title && !line.startsWith("http")))].slice(0, 24);
  if (unique.length === 0) throw new Error("No opportunity requirements could be resolved. Paste the complete job description and try again.");
  const vocabulary = Array.isArray(profile.skillVocabulary) ? profile.skillVocabulary : [];
  const digest = sha256(resolved.text).slice("sha256:".length, "sha256:".length + 12);
  return {
    opportunityId: `opportunity-${digest}`,
    source: resolved.source,
    title,
    organization,
    summary: lines.filter((line) => line !== title && line !== organization).slice(0, 3).join(" ").slice(0, 600),
    requirements: unique.map((statement, index) => ({ requirementId: `requirement-${String(index + 1).padStart(3, "0")}-${slug(statement)}`,
      text: statement, keywords: detectSkills(statement, vocabulary) }))
  };
}

function parseJsonSource(value: unknown, role: string): unknown {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { throw new Error(`Reviewed source '${role}' must contain valid JSON.`); }
}

function projectEvidenceDocument(value: unknown): JsonRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Candidate evidence is required before a document can be projected.");
  const evidence = value as JsonRecord;
  const candidate = evidence.candidate && typeof evidence.candidate === "object" && !Array.isArray(evidence.candidate)
    ? evidence.candidate as JsonRecord : {};
  const experiences = records(evidence.experiences);
  const contact = [text(candidate.email), text(candidate.phone)].filter(Boolean).join(" | ");
  const skills = [...new Set(experiences.flatMap((item) => Array.isArray(item.skills) ? item.skills.map(String) : []))];
  const experienceItems = experiences.map((item) => {
    const context = [text(item.role), text(item.organization)].filter(Boolean).join(", ");
    const dates = [text(item.start), text(item.end)].filter(Boolean).join(" - ");
    const prefix = [context, dates ? `(${dates})` : ""].filter(Boolean).join(" ");
    return { text: `${prefix}${prefix ? ": " : ""}${text(item.statement)}` };
  });
  const blocks: JsonRecord[] = [
    { kind: "identity", primary: text(candidate.name) || "Imported candidate", secondary: text(candidate.headline), metadata: contact },
    ...(text(candidate.headline) ? [{ kind: "section", title: "PROFESSIONAL PROFILE", content: [{ kind: "paragraph", text: text(candidate.headline) }] }] : []),
    ...(skills.length > 0 ? [{ kind: "section", title: "CORE EXPERTISE", content: [{ kind: "paragraph", text: skills.join(" · ") }] }] : []),
    { kind: "section", title: "PROFESSIONAL EXPERIENCE", content: [{ kind: "list", items: experienceItems }] },
    { kind: "section", title: "EVIDENCE INTEGRITY", content: [{ kind: "emphasis", text: "This preview is projected only from evidence resolved from the selected candidate document." }] }
  ];
  return { documentType: "semantic-document.v1", page: { size: "letter", orientation: "portrait", marginIntent: "professional-resume" }, blocks };
}

function materialize(value: unknown, roles: ReadonlyMap<string, unknown>): unknown {
  if (Array.isArray(value)) return value.map((item) => materialize(item, roles));
  if (!value || typeof value !== "object") return value;
  const record = value as JsonRecord;
  if (typeof record.$fromRole === "string" && Object.keys(record).length === 1) {
    if (!roles.has(record.$fromRole)) throw new Error(`Composition role '${record.$fromRole}' has not been resolved.`);
    return roles.get(record.$fromRole);
  }
  return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, materialize(item, roles)]));
}

export async function resolveConsumerInput(workspaceRoot: string, operation: ResolutionOperation, sourceStates: Readonly<Record<string, unknown>>): Promise<JsonRecord> {
  const root = path.resolve(workspaceRoot);
  const authorityPath = path.resolve(root, operation.authorityRef);
  if (!(authorityPath === root || authorityPath.startsWith(`${root}${path.sep}`))) throw new Error("Input resolution authority must remain inside the consumer workspace.");
  const authority = JSON.parse(fs.readFileSync(authorityPath, "utf8")) as JsonRecord;
  if (authority.authorityType !== "consumer-input-resolution-authority.v1") throw new Error("Input resolution authority type is not admitted.");
  const observedDigest = canonicalDigest(authority);
  if (observedDigest !== operation.authorityDigest) throw new Error(`INPUT_RESOLUTION_AUTHORITY_DIGEST_DIVERGENCE: expected '${operation.authorityDigest}' observed '${observedDigest}'.`);
  const recipe = records(authority.recipes).find((candidate) => candidate.recipeId === operation.recipeId);
  if (!recipe) throw new Error(`Input resolution recipe '${operation.recipeId}' is not declared.`);
  const sources = new Map(operation.sourceBindings.map((binding) => [binding.role, sourceStates[binding.stateId]]));
  const roles = new Map<string, unknown>();
  for (const step of records(recipe.steps)) {
    const primitive = text(step.primitive);
    if (primitive === "extract-evidence-document") {
      roles.set(text(step.targetRole), await extractEvidenceDocument(sources.get(text(step.sourceRole)), findProfile(authority, step.profileId)));
    } else if (primitive === "extract-requirement-source") {
      roles.set(text(step.targetRole), await extractRequirementSource(sources.get(text(step.urlSourceRole)), sources.get(text(step.textSourceRole)), findProfile(authority, step.profileId)));
    } else if (primitive === "parse-json") {
      roles.set(text(step.targetRole), parseJsonSource(sources.get(text(step.sourceRole)), text(step.sourceRole)));
    } else if (primitive === "project-evidence-document") {
      if (!roles.has(text(step.sourceRole))) throw new Error(`Document projection role '${text(step.sourceRole)}' has not been resolved.`);
      roles.set(text(step.targetRole), projectEvidenceDocument(roles.get(text(step.sourceRole))));
    } else if (primitive === "compose-record") {
      roles.set(text(step.targetRole), materialize(step.template, roles));
    } else throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: input resolution primitive '${primitive}'.`);
  }
  const outputs = Object.fromEntries(records(recipe.outputs).map((output) => {
    const outputRole = text(output.outputRole); const fromRole = text(output.fromRole);
    if (!roles.has(fromRole)) throw new Error(`Input resolution output role '${fromRole}' has not been resolved.`);
    return [outputRole, roles.get(fromRole)];
  }));
  return { disposition: "ADMITTED", recipeId: operation.recipeId, authorityDigest: observedDigest, outputs };
}
