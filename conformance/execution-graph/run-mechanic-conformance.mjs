// Runs the declared mechanic conformance vectors against one target's
// transformation evaluator. The vectors are the authority; this only reports.
//
//   node conformance/execution-graph/run-mechanic-conformance.mjs <evaluator.mjs> [export]
//
// The evaluator is called as evaluate(expression, scope). A vector stating
// `value` must produce exactly that value. A vector stating `notAdmitted` must
// refuse: the target may throw, or return the neutral code, but it may not
// return a value.
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const vectorDir = path.join(here, 'mechanics');

const [evaluatorPath, exportName = 'evaluateExpression'] = process.argv.slice(2);
if (!evaluatorPath) { console.error('usage: run-mechanic-conformance.mjs <evaluator.mjs> [export]'); process.exit(2); }
const evaluate = (await import(pathToFileURL(path.resolve(evaluatorPath)).href))[exportName];
if (typeof evaluate !== 'function') { console.error('EVALUATOR_EXPORT_NOT_FOUND: ' + exportName); process.exit(2); }

const files = (await fs.readdir(vectorDir)).filter(f => f.endsWith('.v1')).sort();
const report = [];
let pass = 0, fail = 0;
for (const file of files) {
  const spec = JSON.parse(await fs.readFile(path.join(vectorDir, file), 'utf8'));
  const failures = [];
  for (const vector of spec.vectors) {
    let actual;
    try { actual = { value: evaluate(structuredClone(vector.expression), structuredClone(vector.scope)) }; }
    catch (error) { actual = { refused: error?.code ?? error?.constructor?.name ?? 'THROWN' }; }
    const expected = vector.outcome;
    let ok;
    if (expected.notAdmitted !== undefined) {
      // A refusal may be thrown, or returned as the neutral code itself.
      ok = actual.refused !== undefined || actual.value === expected.notAdmitted;
    } else {
      ok = actual.refused === undefined && isDeepStrictEqual(normalize(actual.value), normalize(expected.value));
    }
    if (ok) pass++; else { fail++; failures.push({ label: vector.label, expected, actual }); }
  }
  report.push({ mechanicId: spec.mechanicId, vectors: spec.vectors.length, failures });
}

// Render undefined visibly; JSON hides it as null and would show a real
// absence mismatch as two identical strings.
function show(v) { return JSON.stringify(v, (_, x) => x === undefined ? '<undefined>' : x); }

// undefined is not a declared value; a target that produces it has not produced absence.
function normalize(v) {
  if (v === undefined) return { __undefined: true };
  if (Array.isArray(v)) return v.map(normalize);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).map(k => [k, normalize(v[k])]));
  return v;
}

const nonConformant = report.filter(r => r.failures.length);
console.log('vectors passed      : ' + pass);
console.log('vectors failed      : ' + fail);
console.log('mechanics conformant: ' + (report.length - nonConformant.length) + '/' + report.length);
if (nonConformant.length) {
  console.log('\nnon-conformant mechanics:');
  for (const r of nonConformant) {
    console.log('  ' + r.mechanicId + '  (' + r.failures.length + '/' + r.vectors + ')');
    for (const f of r.failures) {
      const exp = f.expected.notAdmitted !== undefined ? 'refuse ' + f.expected.notAdmitted : show(f.expected.value);
      const act = f.actual.refused !== undefined ? 'refused ' + f.actual.refused : show(f.actual.value);
      console.log('      ' + f.label + '\n         declared: ' + exp + '\n         observed: ' + act);
    }
  }
}
process.exitCode = fail ? 1 : 0;
