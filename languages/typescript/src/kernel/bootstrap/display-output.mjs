// The kernel carrier's declared-output mechanic for the Node target: a generic
// emitter over the declared sfx-display-document.v1 block vocabulary. The
// estate's display transformation carries every label, value, status, note and
// timing; this module contributes characters, indentation and the markdown
// heading style only. It holds no capability identity and no command-specific
// string: an unrecognised block type is skipped, never invented around.

const GLYPHS = Object.freeze({ completed: '\u2713', failed: '\u00d7', unobserved: '\u2013' });

export const pretty = value => JSON.stringify(value ?? null, null, 2);

// Terminal control characters are dropped; a declared value is never rewritten,
// only made safe to print.
export const safe = value => String(value ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');

export const glyphOf = status => GLYPHS[status] ?? '';

// A path selection over the delivered outcome, rooted at the execution result.
export function select(value, path) {
  return String(path).split('.')
    .reduce((current, key) => (current === null || current === undefined ? current : current[key]), value);
}

function scalar(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return pretty(value);
}

function entryBody(entry) {
  return safe(entry.text)
    + (entry.note ? `  (${safe(entry.note)})` : '')
    + (entry.admission ? ` ${safe(entry.admission)}` : '')
    + (entry.timing ? `  ${safe(entry.timing)}` : '');
}

function entryBytes(entry, depth) {
  const glyph = glyphOf(entry.status);
  return `${'  '.repeat(depth)}${glyph ? `${glyph} ` : ''}${entryBody(entry)}`;
}

const objectValue = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const objectEntries = entries => (Array.isArray(entries) ? entries : []).filter(objectValue);

function* treeBytes(entries, depth) {
  for (const entry of objectEntries(entries)) {
    yield entryBytes(entry, depth);
    yield* treeBytes(entry.children, depth + 1);
  }
}

function blockBytes(block, as) {
  switch (block.type) {
    case 'heading': return as === 'markdown' ? `## ${safe(block.text)}`
      : `${safe(block.text)}\n${'-'.repeat(safe(block.text).length)}`;
    case 'field': return `${safe(block.label)} ${safe(block.value)}${block.note ? `  (${safe(block.note)})` : ''}`;
    case 'lane': return [...(block.label ? [safe(block.label)] : []), ...objectEntries(block.entries).map(entry => entryBytes(entry, 1))].join('\n');
    case 'tree': return [...(block.label ? [safe(block.label)] : []), ...treeBytes(block.entries ?? [], 0)].join('\n');
    case 'list': return Array.isArray(block.items) && block.items.length
      ? objectEntries(block.items).map(entry => entryBytes(entry, 0)).join('\n') : safe(block.emptyText);
    case 'display': return block.as === 'json' ? pretty(block.value) : safe(scalar(block.value));
    case 'line': return safe(block.text);
    case 'blank': return '';
    default: return null;
  }
}

export function emitDocument(document, { as } = {}) {
  if (!Array.isArray(document?.blocks)) {
    throw new Error('DISPLAY_DOCUMENT_MALFORMED: The declared display document carries no blocks.');
  }
  const lines = [];
  for (const block of document.blocks) {
    if (!objectValue(block)) continue;
    const emitted = blockBytes(block, as);
    if (emitted !== null) lines.push(emitted);
  }
  return lines.join('\n');
}

// The whole human-mode dispatch: a declared document owns the reading; a
// declared legacy selection is applied read-side; a narrative is human language
// the estate composed and is printed as delivered. Nothing else is printed.
export function emitDisplay(outcome, format) {
  const display = outcome?.display;
  if (display && typeof display === 'object') {
    if (display.document && typeof display.document === 'object') return emitDocument(display.document, { as: format });
    if (typeof display.select === 'string') {
      const value = select(outcome?.result, display.select);
      return display.as === 'json' ? pretty(value) : safe(scalar(value));
    }
  }
  if (Array.isArray(outcome?.narrative) && outcome.narrative.every(line => typeof line === 'string'))
    return safe(outcome.narrative.join('\n'));
  throw new Error('DISPLAY_DOCUMENT_NOT_DECLARED: The capability declares no display document for human output; use --json for the canonical result.');
}

export function scale(milliseconds) {
  return Math.abs(milliseconds) >= 1000 ? `${(milliseconds / 1000).toFixed(2)} s` : `${milliseconds} ms`;
}

export function duration(value) {
  return typeof value === 'number' && Number.isFinite(value) ? scale(value) : '';
}

export function formatGap(milliseconds) {
  return typeof milliseconds === 'number' && Number.isFinite(milliseconds)
    ? `(${milliseconds < 0 ? '-' : '+'}${scale(Math.abs(milliseconds))})` : '';
}

function eventTime(event) {
  for (const value of [event?.observedAt, event?.completedAt, event?.startedAt]) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
      const parsed = Date.parse(value);
      if (!Number.isNaN(parsed)) return parsed;
    }
  }
  return undefined;
}

// The story stream's clock: consecutive streamed entries inside one invocation.
export function createStreamClock() {
  let first;
  let previous;
  return {
    gap(event) {
      const time = eventTime(event);
      if (time === undefined) return '';
      const delta = previous === undefined ? undefined : time - previous;
      first ??= time;
      previous = time;
      return delta === undefined ? '' : formatGap(delta);
    },
    total() { return first !== undefined && previous !== undefined && previous !== first ? scale(previous - first) : ''; }
  };
}

// The streamed observation's human line: the declared display entry owns the
// bytes; this emitter renders the glyph, the observed time and the indent. An
// event without a declared entry keeps a declared-field-only mechanical line.
export function observationLine(event, gap = '') {
  const when = typeof event?.observedAt === 'string' ? event.observedAt.slice(11, 23) : '';
  const entry = event?.display?.entry;
  let line;
  if (entry && typeof entry === 'object') line = [' ', glyphOf(entry.status), when, entryBody(entry)].filter(Boolean).join(' ');
  else if (typeof event?.semanticRole === 'string') {
    const label = semanticLabel(event);
    const isEdge = typeof event.edgeId === 'string';
    const timing = duration(event.durationMilliseconds);
    const admission = isEdge && typeof event.admissionDisposition === 'string' ? event.admissionDisposition : '';
    const mark = isEdge ? '\u21b3' : event.semanticRole === 'MECHANIC' ? '\u00b7' : '\u2713';
    line = [' ', mark, when, label, admission, timing].filter(Boolean).join(' ');
  } else {
    const subject = event?.phase ?? event?.scenarioId ?? event?.stepId ?? '';
    line = [' ', '.', when, event?.observationType, subject, event?.status].filter(Boolean).join(' ');
  }
  const text = safe(line);
  return gap ? `${text} ${safe(gap)}` : text;
}

function semanticLabel(event) {
  const mechanic = [event.mechanicId, event.mechanicPath].filter(Boolean).join(' ');
  if (event.semanticRole === 'SCENARIO_OUTCOME') return `scenario ${event.scenarioId}`;
  if (event.semanticRole === 'MECHANIC') return mechanic || event.cellId;
  if (event.responsibilityKind === 'invoke-scenario') return `scenario ${event.childScenarioId ?? event.responsibilityId}`;
  return event.responsibilityId ?? event.cellId ?? event.edgeId;
}
