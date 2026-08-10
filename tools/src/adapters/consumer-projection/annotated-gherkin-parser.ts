import type { AnnotatedGherkinScenario, GherkinParser } from "../../ports/consumer-projection/gherkin-parser.js";

const tagPattern = /^@([a-z-]+)(?::(\S+))?$/;
const requiredTags = [
  "scenario", "input", "input-contract", "event", "event-authority", "outcome", "outcome-contract"
] as const;

function parseTagLine(line: string): Readonly<Record<string, string | true>> {
  const tags: Record<string, string | true> = {};
  for (const token of line.trim().split(/\s+/)) {
    const match = tagPattern.exec(token);
    const key = match?.[1];
    if (key) tags[key] = match[2] ?? true;
  }
  return tags;
}

interface PartialScenario {
  readonly name: string;
  readonly tags: Readonly<Record<string, string | true>>;
  given: string | null;
  when: string | null;
  then: string | null;
}

function admit(scenario: PartialScenario): AnnotatedGherkinScenario {
  const missing = requiredTags.filter((tag) => scenario.tags[tag] === undefined);
  if (missing.length > 0) {
    throw new Error(`Scenario "${scenario.name}" is missing required tag(s): ${missing.map((tag) => `@${tag}`).join(", ")}`);
  }
  for (const [step, value] of [["given", scenario.given], ["when", scenario.when], ["then", scenario.then]] as const) {
    if (!value) throw new Error(`Scenario "${scenario.name}" (@scenario:${String(scenario.tags.scenario)}) has no ${step} step.`);
  }
  return Object.freeze({
    name: scenario.name,
    tags: scenario.tags,
    given: scenario.given as string,
    when: scenario.when as string,
    then: scenario.then as string
  });
}

export class AnnotatedGherkinParser implements GherkinParser {
  parse(source: string): readonly AnnotatedGherkinScenario[] {
    const scenarios: PartialScenario[] = [];
    let pendingTags: Readonly<Record<string, string | true>> = {};
    let current: PartialScenario | null = null;
    const flush = (): void => {
      if (current) scenarios.push(current);
      current = null;
    };

    for (const rawLine of source.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      if (line.startsWith("@")) {
        pendingTags = { ...pendingTags, ...parseTagLine(line) };
        continue;
      }
      if (line.startsWith("Feature:")) {
        flush();
        continue;
      }
      if (line.startsWith("Scenario:")) {
        flush();
        current = { name: line.slice("Scenario:".length).trim(), tags: pendingTags, given: null, when: null, then: null };
        pendingTags = {};
        continue;
      }
      if (!current) continue;
      if (line.startsWith("Given ")) current.given = line.slice("Given".length).trim();
      else if (line.startsWith("When ")) current.when = line.slice("When".length).trim();
      else if (line.startsWith("Then ")) current.then = line.slice("Then".length).trim();
    }
    flush();
    return Object.freeze(scenarios.map(admit));
  }
}

export function parseAnnotatedGherkin(source: string): readonly AnnotatedGherkinScenario[] {
  return new AnnotatedGherkinParser().parse(source);
}
