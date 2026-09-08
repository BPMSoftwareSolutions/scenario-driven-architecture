// Runs the declared mechanic conformance vectors against the Python evaluator.
// The Python process reads one vector on stdin and answers with a value or a
// refusal code, so the shared Node runner judges every target by the same rule.
//
//   node conformance/execution-graph/run-mechanic-conformance.mjs \
//     conformance/execution-graph/python-mechanic-evaluator-bridge.mjs
//
// SFX_PYTHON may name the interpreter; it defaults to `python`.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const python = process.env.SFX_PYTHON ?? 'python';
const evaluator = path.join(path.dirname(fileURLToPath(import.meta.url)),
  '..', '..', 'languages', 'python', 'src', 'scenario_kernel', 'adapters', 'semantic_transformation_evaluator.py');

export function evaluateExpression(expression, scope) {
  const output = execFileSync(python, [evaluator], {
    input: JSON.stringify({ expression, scope }),
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, PYTHONUTF8: '1' }
  }).trim();
  const result = JSON.parse(output);
  if (result.refused !== undefined) {
    const error = new Error(result.refused);
    error.code = result.refused;
    throw error;
  }
  return result.value;
}
