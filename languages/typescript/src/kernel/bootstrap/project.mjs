import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readKernelBootConfiguration } from './runtime-configuration.mjs';
import { createDatabaseConnectBoundary, connectionString, sql } from './database-connect-boundary.mjs';
import { withDatabaseReadSession, digest, hash, normalizeSql, pinModel, stable } from './database-read-session.mjs';
import { createDataAccess } from './data-access.mjs';

// Projection on the kernel ground. The declared documents are read through the
// kernel's declared data-access read (capability-authority with documents), the
// workspace is staged, and the admitted consumer projector -- frozen by the M2
// policy; no projector mechanic is added here -- writes the per-target carriers
// under <workspace>/projected. A projection is review/publish output: nothing
// here is on the invocation path, and no reader, loader or graph source
// consults it. Unlike invocation this is a file-writing lifecycle command, so
// no memory-process restriction applies.
const OPERATION = 'project';
const ADMITTED_TARGETS = Object.freeze(['node', 'python', 'csharp']);
const ADMITTED_CODEGEN_PATTERNS = Object.freeze(['sequence', 'selection', 'broadcast', 'join', 'recurrence',
  'return', 'failure', 'cancellation', 'decomposition', 'for-each']);
const requestFields = ['object', 'verb', 'subject', 'workspace', 'targets', 'fullMechanics', 'codegenPatterns'];

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const present = value => typeof value === 'string' && value.length > 0;

export function validateProjectRequest(request) {
  if (!object(request) || request.object !== 'capability' || request.verb !== OPERATION
    || !Object.keys(request).every(key => requestFields.includes(key))) throw new Error('PROJECTION_COMMAND_REJECTED');
  if (!present(request.subject)) throw new Error('PROJECTION_CAPABILITY_REQUIRED');
  if (!present(request.workspace)) throw new Error('PROJECTION_WORKSPACE_REQUIRED');
  if (request.targets !== undefined && (!Array.isArray(request.targets) || request.targets.length === 0
    || !request.targets.every(target => ADMITTED_TARGETS.includes(target)))) throw new Error('PROJECTION_TARGETS_REJECTED');
  if (request.fullMechanics !== undefined && request.fullMechanics !== true) throw new Error('PROJECTION_FULL_MECHANICS_REJECTED');
  if (request.codegenPatterns !== undefined && (!Array.isArray(request.codegenPatterns) || request.codegenPatterns.length === 0
    || !request.codegenPatterns.every(pattern => present(pattern) && ADMITTED_CODEGEN_PATTERNS.includes(pattern)))) {
    throw new Error('PROJECTION_CODEGEN_PATTERNS_REJECTED');
  }
  return request;
}

// One declared read supplies the capability's retained declaration documents;
// the read's identity is attached to the outcome as evidence.
async function readDocuments({ sdaRoot, readQuery }, capabilityId) {
  const dataAccess = await createDataAccess({ sdaRoot, query: readQuery });
  const read = await dataAccess.read('capability-authority', { capabilityId, includeDocuments: 1 }, { retainObjects: false });
  const raw = read.recordsets?.[0]?.[0]?.documents;
  if (typeof raw !== 'string' || !raw.length) throw new Error('PROJECTION_DECLARATION_NOT_FOUND:' + capabilityId);
  const documents = JSON.parse(raw);
  if (!Array.isArray(documents)) throw new Error('PROJECTION_DECLARATION_REJECTED:' + capabilityId);
  return { documents, snapshotId: read.snapshotId, projectionDigest: read.projectionDigest };
}

async function stageWorkspace(workspace, documents) {
  const staged = [];
  for (const entry of documents) {
    if (!object(entry) || !present(entry.entry_id) || typeof entry.document !== 'string') throw new Error('PROJECTION_DECLARATION_REJECTED');
    const file = path.resolve(workspace, entry.entry_id);
    const relative = path.relative(workspace, file);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('PROJECTION_ENTRY_PATH_ESCAPED:' + entry.entry_id);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, entry.document.endsWith('\n') ? entry.document : `${entry.document}\n`, 'utf8');
    staged.push(entry.entry_id);
  }
  return staged;
}

// A canonical cell that carries a provider slot is a mechanic the target must
// embody. Full mechanics means every one of them resolves to a projected binding.
function inspectPlan(target, plan) {
  const bindings = plan?.realizationOverlay?.providerBindings ?? [];
  const boundSlots = new Set(bindings.map(binding => binding.slotId));
  const required = (plan?.canonicalGraph?.cells ?? []).filter(cell => present(cell?.execution?.providerSlotId));
  const unbound = required.filter(cell => !boundSlots.has(cell.execution.providerSlotId));
  return { target, canonicalGraphDigest: plan?.canonicalGraphDigest, realizedGraphDigest: plan?.realizedGraphDigest,
    providerBindings: bindings.length, requiredSlots: required.length, mechanicsComplete: unbound.length === 0,
    unboundSlots: unbound.map(cell => cell.execution.providerSlotId) };
}

async function countFiles(root) {
  let files = 0;
  let bytes = 0;
  const walk = async directory => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile()) { files++; bytes += (await fs.stat(file)).size; }
    }
  };
  await walk(root);
  return { files, bytes };
}

async function project(request, { sdaRoot }, readQuery) {
  const workspace = path.resolve(request.workspace);
  const { documents, snapshotId, projectionDigest } = await readDocuments({ sdaRoot, readQuery }, request.subject);
  const staged = await stageWorkspace(workspace, documents);
  const outDir = path.join(workspace, 'projected');
  await fs.rm(outDir, { recursive: true, force: true });
  const projectorFile = path.join(sdaRoot, 'artifacts/tools/dist/interfaces/consumer-projection/project.js');
  try { await fs.access(projectorFile); } catch { throw new Error('SDA_PROJECTION_TOOLS_NOT_BUILT'); }
  const { projectConsumerCapability } = await import(pathToFileURL(projectorFile).href);
  await projectConsumerCapability(workspace, {
    ...(request.targets === undefined ? {} : { projectionTargets: request.targets }),
    ...(request.fullMechanics === true ? { fullMechanics: true } : {}),
    ...(request.codegenPatterns === undefined ? {} : { codegenPatterns: request.codegenPatterns }),
    repositoryRoot: sdaRoot });
  const planDir = path.join(outDir, 'execution-plans');
  const planFiles = (await fs.readdir(planDir)).filter(file => file.endsWith('.v3.json')).sort();
  const plans = [];
  for (const file of planFiles) plans.push(inspectPlan(file.replace(/^consumer-execution-plan\.|\.v3\.json$/g, ''),
    JSON.parse(await fs.readFile(path.join(planDir, file), 'utf8'))));
  const conformance = JSON.parse(await fs.readFile(path.join(outDir, 'projection-conformance.json'), 'utf8'));
  const written = await countFiles(outDir);
  return { capabilityId: request.subject, workspace, outDir, targets: plans.map(plan => plan.target),
    documents: staged.length, files: written.files, bytes: written.bytes,
    fullMechanics: request.fullMechanics === true, codegenPatterns: request.codegenPatterns ?? [],
    plans, conformance: conformance.disposition,
    evidence: { snapshotId, projectionDigest } };
}

// The projection lifecycle command on the kernel ground. The caller may supply
// an already-open boot configuration; the default is the kernel's own boot
// configuration. The declared documents come from the kernel's declared
// data-access read; no database checkout or carried SQL is named here.
export async function runProject({ request, bootConfiguration } = {}) {
  const validated = validateProjectRequest(request);
  const config = bootConfiguration ?? readKernelBootConfiguration();
  const { connectionEnvironmentVariable, queryRowLimit, requestTimeoutMs, sdaRoot } = config;
  const connect = createDatabaseConnectBoundary({ sql,
    connectionString: connectionString(connectionEnvironmentVariable),
    connectionName: connectionEnvironmentVariable, requestTimeoutMs });
  return withDatabaseReadSession({ connect, sql, pinModel, normalizeSql, stable, hash, digest, queryRowLimit },
    readQuery => project(validated, { sdaRoot }, readQuery));
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [requestFile] = process.argv.slice(2);
  if (!requestFile) {
    console.error('usage: node languages/typescript/src/kernel/bootstrap/project.mjs <request.json>');
    process.exitCode = 2;
  } else {
    fs.readFile(requestFile, 'utf8').then(JSON.parse).then(document =>
      runProject({ request: document.deliveryType === 'sfx-command-delivery.v1' ? document.request : document }))
      .then(outcome => {
        process.stdout.write(JSON.stringify({ disposition: 'terminated', outcome }) + '\n');
      })
      .catch(error => {
        const message = error.message ?? 'PROJECTION_FAILED';
        const code = /^[A-Z][A-Z0-9_]+(?=:|$)/.exec(message)?.[0] ?? 'PROJECTION_FAILED';
        process.stdout.write(JSON.stringify({ disposition: 'failed', errorCode: code, error: { code, message } }) + '\n');
        process.exitCode = 4;
      });
  }
}
