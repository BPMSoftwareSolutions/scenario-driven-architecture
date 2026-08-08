"use strict";

const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const LANGUAGES_DIR = path.join(REPO_ROOT, "languages");

/**
 * Scans languages/*\/binding/*.binding.json. This is the inventory: a
 * language becomes known to the harness purely by having a binding manifest
 * on disk, so adding a fifth language never requires touching this file.
 */
function discoverLanguageBindings() {
  if (!fs.existsSync(LANGUAGES_DIR)) return [];

  const languages = fs
    .readdirSync(LANGUAGES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const discovered = [];
  for (const language of languages) {
    const bindingDir = path.join(LANGUAGES_DIR, language, "binding");
    if (!fs.existsSync(bindingDir)) continue;

    const files = fs.readdirSync(bindingDir).filter((f) => f.endsWith(".binding.json"));
    for (const file of files) {
      const bindingPath = path.join(bindingDir, file);
      const binding = JSON.parse(fs.readFileSync(bindingPath, "utf8"));
      discovered.push({ language, bindingPath, binding });
    }
  }
  return discovered;
}

module.exports = { discoverLanguageBindings, REPO_ROOT, LANGUAGES_DIR };
