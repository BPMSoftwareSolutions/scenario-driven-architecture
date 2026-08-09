#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { FileSystemAuthorityRepository } = require("./authority-repository");

function main(argv = process.argv.slice(2)) {
  const [workspaceLocation, capabilityId] = argv;
  if (!workspaceLocation || !capabilityId) {
    console.error("Usage: node queries-consumer-conformance.js <consumer-workspace-root> <capability-id>");
    return 2;
  }
  try {
    const workspace = new FileSystemAuthorityRepository().loadConsumerWorkspace(path.resolve(workspaceLocation));
    const result = workspace.queryConformance(capabilityId);
    console.log(JSON.stringify(result, null, 2));
    return result.disposition === "CONFORMING" ? 0 : 1;
  } catch (error) {
    console.error(`Conformance query failed: ${error.message}`);
    return 2;
  }
}

if (require.main === module) process.exitCode = main();

module.exports = { main };
