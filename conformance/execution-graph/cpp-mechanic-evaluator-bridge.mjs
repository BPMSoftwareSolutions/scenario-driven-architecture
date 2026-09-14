// Runs the declared mechanic conformance vectors against the C++ evaluator host.
// The host process reads one vector on stdin and answers with a value or a
// refusal code, so the shared Node runner judges every target by the same rule.
//
//   node conformance/execution-graph/run-mechanic-conformance.mjs \
//     conformance/execution-graph/cpp-mechanic-evaluator-bridge.mjs
//
// The host is built once on first use and then answers one vector per process.
// SDA_CPP_VECTOR_HOST names a prebuilt executable; otherwise SDA_CXX (default
// `c++`) compiles the portable sources with -std=c++20 -O2.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cppRoot = path.join(here, '..', '..', 'languages', 'cpp');

const sources = [
  path.join(cppRoot, 'conformance', 'mechanic_vector_host.cpp'),
  path.join(cppRoot, 'graph', 'ordered_json.cpp'),
  path.join(cppRoot, 'graph', 'transformation_evaluator.cpp'),
  path.join(cppRoot, 'platform', 'sha256.cpp')
];

function resolveHost() {
  const configured = process.env.SDA_CPP_VECTOR_HOST;
  if (configured) return configured;
  const executable = path.join(
    os.tmpdir(),
    process.platform === 'win32' ? 'sda-cpp-mechanic-vector-host.exe' : 'sda-cpp-mechanic-vector-host'
  );
  const compiler = process.env.SDA_CXX ?? 'c++';
  const stale = !fs.existsSync(executable)
    || sources.some((source) => fs.statSync(source).mtimeMs > fs.statSync(executable).mtimeMs);
  if (stale) {
    execFileSync(
      compiler,
      ['-std=c++20', '-O2', '-I', cppRoot, '-o', executable, ...sources],
      { stdio: 'inherit', windowsHide: true }
    );
  }
  return executable;
}

const executable = resolveHost();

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
