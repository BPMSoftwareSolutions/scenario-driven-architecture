import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { stableDeclarationKey } from './declaration-cache.mjs';

// A host's own authority, pinned by digest (ADR-0020; rules H1-H10 of
// kernel/semantic-authority/execution/host-authority-bundle.semantic-authority.json).
// The manifest names the subjects the bundle serves and, for every declared
// read those deliveries make, the read id, its exact input and the document
// holding exactly what the read returns. The kernel admits the bundle once,
// before it serves anything, and answers a served delivery's declared reads
// from it with no estate read.
export const HOST_AUTHORITY_BUNDLE_TYPE = 'host-authority-bundle.v1';
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

export class HostAuthorityError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'HostAuthorityError';
    this.code = code;
    this.exitCode = 4;
  }
}

export const hostAuthorityDigest = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');

const text = value => typeof value === 'string' && value.length > 0;
const sameInput = (left, right) => stableDeclarationKey(left) === stableDeclarationKey(right);

function parse(bytes) {
  try { return JSON.parse(bytes.toString('utf8')); }
  catch { throw new HostAuthorityError('HOST_AUTHORITY_MALFORMED', 'A host authority document is not JSON.'); }
}

function document(root, declared) {
  if (!text(declared?.path) || typeof declared.digest !== 'string' || !DIGEST_PATTERN.test(declared.digest))
    throw new HostAuthorityError('HOST_AUTHORITY_MALFORMED', 'Every document names its path and sha256 digest.');
  const resolved = path.resolve(root, declared.path);
  const relative = path.relative(root, resolved);
  if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep))
    throw new HostAuthorityError('HOST_AUTHORITY_MALFORMED', "A document path leaves the manifest's directory: " + declared.path);
  if (!fs.existsSync(resolved))
    throw new HostAuthorityError('HOST_AUTHORITY_NOT_FOUND', 'A host authority document is missing: ' + declared.path);
  const bytes = fs.readFileSync(resolved);
  if (hostAuthorityDigest(bytes) !== declared.digest)
    throw new HostAuthorityError('HOST_AUTHORITY_DOCUMENT_DIGEST_MISMATCH',
      'A host authority document does not match its digest: ' + declared.path);
  return parse(bytes);
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Admits the manifest against its pinned digest (H1): every document's digest
// and shape is checked, and any failure refuses with a named code before
// anything is served.
export function admitHostAuthorityBundle(manifestPath, pinnedDigest) {
  const manifestFile = path.resolve(manifestPath);
  if (!fs.existsSync(manifestFile))
    throw new HostAuthorityError('HOST_AUTHORITY_NOT_FOUND', 'The host authority manifest is missing: ' + manifestFile);
  const manifestBytes = fs.readFileSync(manifestFile);
  if (hostAuthorityDigest(manifestBytes) !== pinnedDigest)
    throw new HostAuthorityError('HOST_AUTHORITY_DIGEST_MISMATCH', 'The host authority manifest does not match its pinned digest.');
  const manifest = parse(manifestBytes);
  if (!object(manifest) || manifest.bundleType !== HOST_AUTHORITY_BUNDLE_TYPE || !text(manifest.bundleId)
    || !Array.isArray(manifest.serves) || manifest.serves.length === 0
    || !object(manifest.dataAccessAuthority) || !Array.isArray(manifest.documents))
    throw new HostAuthorityError('HOST_AUTHORITY_MALFORMED', 'The host authority manifest does not have the host-authority-bundle.v1 shape.');
  const serves = new Set();
  for (const subject of manifest.serves) {
    if (!text(subject) || serves.has(subject))
      throw new HostAuthorityError('HOST_AUTHORITY_MALFORMED', 'Every served subject is a distinct non-empty string.');
    serves.add(subject);
  }
  const root = path.dirname(manifestFile);
  const dataAccessAuthority = document(root, manifest.dataAccessAuthority);
  if (!Array.isArray(dataAccessAuthority?.reads))
    throw new HostAuthorityError('HOST_AUTHORITY_MALFORMED', 'The pinned data-access authority declares no reads.');
  const answers = [];
  for (const declared of manifest.documents) {
    if (!object(declared) || !text(declared.read) || !Object.hasOwn(declared, 'input'))
      throw new HostAuthorityError('HOST_AUTHORITY_MALFORMED', 'Every document names its read and input.');
    const result = document(root, declared);
    if (!object(result)) throw new HostAuthorityError('HOST_AUTHORITY_MALFORMED', 'A read document is not an object: ' + declared.read);
    if (answers.some(answer => answer.read === declared.read && sameInput(answer.input, declared.input)))
      throw new HostAuthorityError('HOST_AUTHORITY_MALFORMED', 'Two documents answer the same read and input: ' + declared.read);
    answers.push({ read: declared.read, input: structuredClone(declared.input), result, digest: declared.digest });
  }
  return Object.freeze({
    bundleId: manifest.bundleId,
    bundleDigest: pinnedDigest,
    serves,
    // The boot's read declarations, as the bundle pinned them.
    dataAccessAuthority,
    // Whether the bundle serves this delivery: its request subject is one the bundle declares (H3).
    servesEnvelope: envelope => text(envelope?.request?.subject) && serves.has(envelope.request.subject),
    // The pinned answer to one declared read, matched by read id and exact input.
    find: (readId, input) => answers.find(answer => answer.read === readId && sameInput(answer.input, input))
  });
}

// Records a host authority bundle: while the kernel serves the declared
// subjects from the estate, every declared read those deliveries make is kept
// with its exact input and result. The kernel writes no file: `attachTo` puts
// the whole bundle, every file with its bytes and digest, in a recorded
// delivery's evidence, and the host persists it. A read recorded twice with
// different results makes the recording incoherent, and no bundle is produced.
export function createHostAuthorityRecorder({ bundleId, serves }) {
  const subjects = new Set(serves);
  const reads = [];
  let dataAccessAuthority;
  let conflict;
  const recorder = {
    bundleId,
    serves: subjects,
    recordsEnvelope: envelope => text(envelope?.request?.subject) && subjects.has(envelope.request.subject),
    recordAuthority(authority) { dataAccessAuthority ??= structuredClone(authority); },
    record(readId, input, result) {
      const existing = reads.find(item => item.read === readId && sameInput(item.input, input));
      if (existing === undefined) reads.push({ read: readId, input: structuredClone(input ?? null), result: structuredClone(result) });
      else if (stableDeclarationKey(existing.result) !== stableDeclarationKey(result)) conflict ??= readId;
    },
    // The bundle recorded so far: {bundleId, manifestDigest, files: [{path, digest, base64}]},
    // the manifest first. The manifest digest is the pin the host declares.
    snapshot() {
      if (conflict !== undefined)
        throw new HostAuthorityError('HOST_AUTHORITY_RECORDING_INCOHERENT', 'A read was recorded twice with different results: ' + conflict);
      if (dataAccessAuthority === undefined)
        throw new HostAuthorityError('HOST_AUTHORITY_RECORDING_EMPTY', 'No served delivery was recorded.');
      const files = [];
      const file = (relative, bytes) => {
        const digest = hostAuthorityDigest(bytes);
        if (!files.some(item => item.path === relative)) files.push({ path: relative, digest, base64: bytes.toString('base64') });
        return { path: relative, digest };
      };
      const document = value => {
        const bytes = Buffer.from(JSON.stringify(value), 'utf8');
        return file('reads/' + hostAuthorityDigest(bytes).slice('sha256:'.length) + '.json', bytes);
      };
      const ordinal = (left, right) => left < right ? -1 : left > right ? 1 : 0;
      const documents = [...reads]
        .sort((left, right) => ordinal(left.read, right.read) || ordinal(JSON.stringify(left.input), JSON.stringify(right.input)))
        .map(item => ({ read: item.read, input: item.input, ...document(item.result) }));
      const manifest = {
        bundleType: HOST_AUTHORITY_BUNDLE_TYPE,
        bundleId,
        serves: [...subjects].sort(ordinal),
        dataAccessAuthority: document(dataAccessAuthority),
        documents
      };
      const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
      const manifestDigest = hostAuthorityDigest(manifestBytes);
      files.unshift({ path: 'manifest.json', digest: manifestDigest, base64: manifestBytes.toString('base64') });
      return { bundleId, manifestDigest, files };
    },
    // Puts the bundle recorded so far in a recorded delivery's
    // outcome.evidence.hostAuthorityRecording, or the refusal that stopped it (H9).
    attachTo(result) {
      const outcome = result?.outcome;
      if (outcome === null || typeof outcome !== 'object' || Array.isArray(outcome)) return;
      if (outcome.evidence === null || typeof outcome.evidence !== 'object' || Array.isArray(outcome.evidence)) outcome.evidence = {};
      try { outcome.evidence.hostAuthorityRecording = recorder.snapshot(); }
      catch (error) {
        if (!(error instanceof HostAuthorityError)) throw error;
        outcome.evidence.hostAuthorityRecording = { refused: error.code, message: error.message };
      }
    }
  };
  return recorder;
}

// A delivery's host authority rides its query runner identity, exactly as the
// resolved ground authority and the declaration envelope do: every data access
// created on a served runner answers from the bundle, and one created on a
// recorded runner keeps every read it serves.
const views = new WeakMap();

export function bindHostAuthority(query, { bundle, recorder } = {}) {
  const view = { bundle, recorder, resolutions: [] };
  views.set(query, view);
  return view;
}

export function hostAuthorityFor(query) {
  return query !== null && (typeof query === 'object' || typeof query === 'function') ? views.get(query) : undefined;
}

// The bundle's answer to a served read; one it does not hold is refused, never
// read from the estate (H3).
export function hostAuthorityAnswer(view, readId, input) {
  const answer = view.bundle.find(readId, input);
  if (answer === undefined) throw new Error('HOST_AUTHORITY_READ_NOT_DECLARED:' + readId);
  if (!view.resolutions.some(item => item.digest === answer.digest)) view.resolutions.push({ read: readId, digest: answer.digest });
  return structuredClone(answer.result);
}

// The bundle and every document a served delivery used (H8); undefined for any other delivery.
export function hostAuthorityEvidence(query) {
  const view = hostAuthorityFor(query);
  if (view?.bundle === undefined) return undefined;
  return { bundleId: view.bundle.bundleId, bundleDigest: view.bundle.bundleDigest,
    resolutions: view.resolutions.map(item => ({ ...item })) };
}
