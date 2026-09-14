// Runs the declared mechanic conformance vectors against the Java evaluator
// host. The host process reads one vector on stdin and answers with a value or
// a refusal code, so the shared Node runner judges every target by the same
// rule.
//
//   node conformance/execution-graph/run-mechanic-conformance.mjs \
//     conformance/execution-graph/java-mechanic-evaluator-bridge.mjs
//
// The host compiles once on first use and then answers one vector per process.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const javaDir = path.join(here, '..', '..', 'languages', 'java');
const hostSource = path.join(javaDir, 'conformance', 'mechanic-vector-host', 'MechanicVectorHost.java');
const adapterDir = path.join(javaDir, 'src', 'main', 'java', 'scenario', 'kernel', 'adapters');
const out = path.join(javaDir, 'target', 'mechanic-vector-host-classes');
const sources = [
  hostSource,
  path.join(adapterDir, 'SemanticTransformationEngine.java'),
  path.join(adapterDir, 'SemanticTransformationRefusalException.java'),
  path.join(adapterDir, 'JsonDocuments.java')
];
execFileSync('javac', ['--release', '17', '-encoding', 'UTF-8', '-d', out, ...sources], {
  stdio: 'inherit',
  windowsHide: true
});

export function evaluateExpression(expression, scope) {
  const output = execFileSync('java', ['-cp', out, 'MechanicVectorHost'], {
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
