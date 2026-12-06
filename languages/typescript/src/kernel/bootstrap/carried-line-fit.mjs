// Resident delivery R7 (kernel/semantic-authority/execution/resident-delivery.semantic-authority.json):
// no line a resident kernel writes is longer than another kernel can carry it
// in, half the resident line. An answer over it is written without its
// execution record and an observation record over it as its identifying
// members, each with truncated: true and the bytes it would have written. An
// answer without an execution record is written whole. Size is the UTF-8 bytes
// of the value's compact JSON, without the line's prefix or newline.

// The resident line: the longest envelope line a resident kernel reads.
export const MAXIMUM_RESIDENT_LINE_BYTES = 8 * 1024 * 1024;

// Half the resident line, so a host can carry the line inside another
// kernel's envelope line, even as an escaped string.
export const CARRIED_LINE_BYTES = MAXIMUM_RESIDENT_LINE_BYTES / 2;

const OUTCOME_RECORD = Object.freeze(['executions', 'observations', 'display', 'overlay', 'story']);
const RESULT_RECORD = Object.freeze(['cellTestimony', 'edgeTestimony']);
const OBSERVATION_MEMBERS = Object.freeze(
  ['observationType', 'testimonyType', 'graphId', 'rootExecutionId', 'cellId', 'phase', 'status']);

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// The UTF-8 bytes of the value's compact JSON.
export const size = value => Buffer.byteLength(JSON.stringify(value), 'utf8');

// Whether compact JSON already written is over the carried line; a text too
// short to be over it is not counted (a UTF-16 unit is at most 3 UTF-8 bytes).
export const over = (json, bound = CARRIED_LINE_BYTES) =>
  json.length > bound / 3 && Buffer.byteLength(json, 'utf8') > bound;

// The answer, its own copy, without its execution record; undefined when it
// holds none, so it is written whole.
function withoutExecutionRecord(answer, byteLength) {
  let removed = false;
  const remove = (holder, members) => {
    for (const member of members) {
      if (!Object.hasOwn(holder, member)) continue;
      delete holder[member];
      removed = true;
    }
  };
  if (object(answer) && object(answer.outcome)) {
    remove(answer.outcome, OUTCOME_RECORD);
    if (object(answer.outcome.result)) remove(answer.outcome.result, RESULT_RECORD);
  }
  return removed ? Object.assign(answer, { truncated: true, byteLength }) : undefined;
}

// The record's identifying members it holds that are not null.
function identifyingMembers(record, byteLength) {
  const shortened = {};
  if (object(record))
    for (const member of OBSERVATION_MEMBERS)
      if (Object.hasOwn(record, member) && record[member] !== null) shortened[member] = record[member];
  return Object.assign(shortened, { truncated: true, byteLength });
}

function fitted(value, bound, shorten) {
  const json = JSON.stringify(value);
  const byteLength = Buffer.byteLength(json, 'utf8');
  return byteLength <= bound ? value : shorten(JSON.parse(json), byteLength) ?? value;
}

function fittedText(json, bound, shorten) {
  if (!over(json, bound)) return json;
  const shortened = shorten(JSON.parse(json), Buffer.byteLength(json, 'utf8'));
  return shortened === undefined ? json : JSON.stringify(shortened);
}

// The answer as R7 writes it under the bound: itself, or without its execution record.
export const fitAnswer = (answer, bound = CARRIED_LINE_BYTES) => fitted(answer, bound, withoutExecutionRecord);

// The observation record as R7 writes it under the bound: itself, or its identifying members.
export const fitObservation = (record, bound = CARRIED_LINE_BYTES) => fitted(record, bound, identifyingMembers);

// The compact JSON a writer writes for an answer it already serialized: the
// text itself, or, only when it is over the bound, the shortened answer's.
export const answerText = (json, bound = CARRIED_LINE_BYTES) => fittedText(json, bound, withoutExecutionRecord);

// The compact JSON a writer writes for an observation record it already serialized.
export const observationText = (json, bound = CARRIED_LINE_BYTES) => fittedText(json, bound, identifyingMembers);
