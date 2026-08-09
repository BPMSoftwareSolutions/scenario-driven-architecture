"use strict";

/**
 * Parses the annotated-Gherkin authoring convention: a small, fixed set
 * of @tag:value annotations placed directly above a `Scenario:` line,
 * declaring the canonical identities and contract references a
 * downstream consumer's scenario needs — everything else in the
 * .feature file (Feature/Scenario/Given/When/Then text) is narrative
 * meaning a human wrote, carried through verbatim into the projected
 * GherkinBinding.
 *
 * This is intentionally a small, line-based parser, not a full Gherkin
 * grammar — the input surface this project controls is a fixed
 * annotation convention, not arbitrary third-party .feature files.
 *
 * Recognized tags (all consumed per-scenario, reset after each
 * `Scenario:` line):
 *   @scenario:<id>          required — Scenario.scenarioId
 *   @input:<id>              required — ScenarioInput.inputId
 *   @input-contract:<id>     required — ScenarioInput.contract.contractId
 *   @event:<id>               required — ScenarioEvent.eventId
 *   @event-authority:<id>    required — ScenarioEvent.executionAuthorityId
 *   @outcome:<id>            required — ScenarioOutcome.outcomeId
 *   @outcome-contract:<id>   required — ScenarioOutcome.contract.contractId
 *   @outcome-terminal        optional, no value — ScenarioOutcome.terminal = true
 *
 * Judgment call, flagged: each scenario is assumed to have exactly one
 * Given, one When, one Then (this project's own kernel execution vector
 * is a single admit/execute/admit sequence — multi-step Given/And chains
 * are a real Gherkin feature this first slice doesn't need yet). Each
 * step's GherkinBinding.semanticRef is mechanically derived as
 * "<scenarioId>.given" / ".when" / ".then" rather than separately
 * authored — a simplification, not a limitation of the schema itself
 * (which allows any semanticId), documented here so it's a visible
 * choice, not a silent one.
 */

const TAG_PATTERN = /^@([a-z-]+)(?::(\S+))?$/;

function parseTagLine(line) {
  const tags = {};
  for (const token of line.trim().split(/\s+/)) {
    const match = token.match(TAG_PATTERN);
    if (!match) continue;
    const [, key, value] = match;
    tags[key] = value === undefined ? true : value;
  }
  return tags;
}

function stepText(line, keyword) {
  return line.trim().slice(keyword.length).trim();
}

function parseAnnotatedGherkin(source) {
  const lines = source.split(/\r?\n/);
  const scenarios = [];

  let pendingTags = {};
  let current = null;

  const flush = () => {
    if (current) scenarios.push(current);
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;

    if (line.startsWith("@")) {
      pendingTags = { ...pendingTags, ...parseTagLine(line) };
      continue;
    }

    if (line.startsWith("Scenario:")) {
      flush();
      current = {
        name: line.slice("Scenario:".length).trim(),
        tags: pendingTags,
        given: null,
        when: null,
        then: null
      };
      pendingTags = {};
      continue;
    }

    if (line.startsWith("Feature:")) {
      flush();
      continue;
    }

    if (!current) continue;

    if (line.startsWith("Given ")) {
      current.given = stepText(line, "Given");
    } else if (line.startsWith("When ")) {
      current.when = stepText(line, "When");
    } else if (line.startsWith("Then ")) {
      current.then = stepText(line, "Then");
    }
    // Lines that aren't Given/When/Then (e.g. "And") are out of scope for
    // this first slice's one-step-per-keyword simplification.
  }
  flush();

  return scenarios.map((scenario) => validateScenarioTags(scenario));
}

const REQUIRED_TAGS = ["scenario", "input", "input-contract", "event", "event-authority", "outcome", "outcome-contract"];

function validateScenarioTags(scenario) {
  const missing = REQUIRED_TAGS.filter((tag) => scenario.tags[tag] === undefined);
  if (missing.length > 0) {
    throw new Error(
      `Scenario "${scenario.name}" is missing required tag(s): ${missing.map((t) => `@${t}`).join(", ")}`
    );
  }
  for (const [step, text] of [
    ["given", scenario.given],
    ["when", scenario.when],
    ["then", scenario.then]
  ]) {
    if (!text) {
      throw new Error(`Scenario "${scenario.name}" (@scenario:${scenario.tags.scenario}) has no ${step} step.`);
    }
  }
  return scenario;
}

module.exports = { parseAnnotatedGherkin };
