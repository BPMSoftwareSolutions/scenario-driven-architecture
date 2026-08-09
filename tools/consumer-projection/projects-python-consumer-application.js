"use strict";

function renderPythonProgram() {
  return `# GENERATED PURE PROJECTION SEAM. Do not hand-edit.
from scenario_kernel.platform.consumer import main

raise SystemExit(main(__file__))
`;
}

module.exports = { renderPythonProgram };
