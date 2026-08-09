"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  renderRuntime,
  renderQuery,
  renderCli,
  renderProjectedTest,
  resolvePlatformRuntimeRef
} = require("./projects-node-consumer-application");
const {
  renderProgram
} = require("./projects-csharp-consumer-application");
const { renderPythonProgram } = require("./projects-python-consumer-application");

const FORBIDDEN_EXECUTABLE_MECHANICS = Object.freeze({
  branch: /\b(?:if|else|switch|case)\b|\?\s*[^.]/,
  iteration: /\b(?:for|while|map|flatMap|reduce|forEach)\b/,
  "exception-handling": /\b(?:try|catch|finally)\b/,
  throw: /\bthrow\b/,
  "object-construction": /\bnew\s+[A-Za-z_$]|(?:^|[=(,])\s*\{\s*[A-Za-z_$"']/m,
  serialization: /\b(?:JSON\.(?:parse|stringify)|serialize|deserialize)\b/,
  normalization: /\bnormaliz(?:e|ation)\b/i,
  validation: /\b(?:validate|validator|assert)\b/i,
  fallback: /\b(?:fallback|default)\b|\?\?|\|\|/i,
  retry: /\bretr(?:y|ies)\b/i,
  "state-mutation": /(?:\+\+|--|\.(?:push|pop|shift|unshift|splice)\s*\()/,
  "meaning-hidden-in-text": /(?:score\s*[><=]|business\s*rule|domain\s*logic)/i
});

function validateProjectedMechanicalSterility(projectedRoot) {
  const violations = [];
  const files = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && (entry.name === "bin" || entry.name === "obj")) continue;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(?:js|mjs|cjs|ts|tsx|cs|py|java)$/.test(entry.name)) files.push(full);
    }
  };
  walk(projectedRoot);
  const platformRuntimeRef = resolvePlatformRuntimeRef(path.join(projectedRoot, "node"));
  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    for (const [mechanic, pattern] of Object.entries(FORBIDDEN_EXECUTABLE_MECHANICS)) {
      const matches = source.match(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g")) || [];
      if (matches.length > 0) violations.push({ file: path.relative(projectedRoot, file).replaceAll("\\", "/"), mechanic, count: matches.length });
    }
    const basename = path.basename(file);
    const expectedSource = basename === "Program.generated.cs" ? renderProgram()
      : basename === "consumer.generated.py" ? renderPythonProgram()
      : basename === "capability-runtime.generated.mjs" ? renderRuntime(platformRuntimeRef)
      : basename === "conformance-query.generated.mjs" ? renderQuery(platformRuntimeRef)
        : basename === "capability.projected.test.mjs" ? renderProjectedTest(platformRuntimeRef)
          : basename.endsWith(".generated.mjs") ? renderCli(platformRuntimeRef)
            : null;
    if (expectedSource === null || source !== expectedSource) {
      violations.push({
        file: path.relative(projectedRoot, file).replaceAll("\\", "/"),
        mechanic: "meaning-hidden-in-text",
        count: 1
      });
    }
  }
  const counts = Object.fromEntries(Object.keys(FORBIDDEN_EXECUTABLE_MECHANICS).map((mechanic) => [
    mechanic,
    violations.filter((violation) => violation.mechanic === mechanic).reduce((sum, violation) => sum + violation.count, 0)
  ]));
  return {
    conformanceType: "projected-artifact-mechanical-sterility.v1",
    sourceOrigin: "PROJECTED",
    forbiddenExecutableMechanics: counts,
    violations,
    disposition: violations.length === 0 ? "PURE_PROJECTION_CONFORMS" : "PROJECTED_EXECUTION_MECHANIC_VIOLATION"
  };
}

module.exports = { FORBIDDEN_EXECUTABLE_MECHANICS, validateProjectedMechanicalSterility };
