// Runs the declared mechanic conformance vectors against the C# evaluator host.
// The host process reads one vector on stdin and answers with a value or a
// refusal code, so the shared Node runner judges every target by the same rule.
//
//   node conformance/execution-graph/run-mechanic-conformance.mjs \
//     conformance/execution-graph/csharp-mechanic-evaluator-bridge.mjs
//
// The host builds once on first use and then answers one vector per process.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.join(here, '..', '..', 'languages', 'csharp', 'conformance', 'mechanic-vector-host', 'mechanic-vector-host.csproj');
const dll = path.join(path.dirname(project), 'bin', 'Release', 'net10.0', 'mechanic-vector-host.dll');
execFileSync('dotnet', ['build', project, '-c', 'Release', '-v', 'quiet', '--nologo'], { stdio: 'inherit', windowsHide: true });

export function evaluateExpression(expression, scope) {
  const output = execFileSync('dotnet', [dll], {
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
