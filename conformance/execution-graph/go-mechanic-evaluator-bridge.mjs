// Runs the declared mechanic conformance vectors against the Go evaluator host.
// The host process reads one vector on stdin and answers with a value or a
// refusal code, so the shared Node runner judges every target by the same rule.
//
//   node conformance/execution-graph/run-mechanic-conformance.mjs \
//     conformance/execution-graph/go-mechanic-evaluator-bridge.mjs
//
// The host builds once on first use and then answers one vector per process.
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const hostDir = path.join(here, '..', '..', 'languages', 'go', 'conformance', 'mechanic-vector-host');
const executable = path.join(os.tmpdir(), process.platform === 'win32' ? 'sda-go-mechanic-vector-host.exe' : 'sda-go-mechanic-vector-host');
execFileSync('go', ['build', '-o', executable, '.'], { cwd: hostDir, stdio: 'inherit', windowsHide: true });

export function evaluateExpression(expression, scope) {
  const output = execFileSync(executable, [], {
    input: JSON.stringify({ expression, scope }),
    encoding: 'utf8',
    windowsHide: true
  }).trim();
  const result = JSON.parse(output);
  if (result.refused !== undefined) {
    const error = new Error(result.refused);
    error.code = result.refused;
    throw error;
  }
  return result.value;
}
