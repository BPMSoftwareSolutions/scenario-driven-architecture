import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type {
  CrossLanguageEquivalenceEvidence,
  CrossLanguageEquivalenceInput
} from "./model.js";

interface BehavioralDetails {
  readonly ran?: boolean;
  readonly conforming?: boolean;
}

export class CrossLanguageEquivalenceProvider implements ResponsibilityProvider<
  CrossLanguageEquivalenceInput,
  CrossLanguageEquivalenceEvidence
> {
  readonly responsibilityId = "compare-fixture-dispositions-across-languages";

  async execute(input: CrossLanguageEquivalenceInput): Promise<CrossLanguageEquivalenceEvidence> {
    const languages = input.admissions.map((item) => item.language);
    const rows = input.fixtures.map((fixture) => {
      const perLanguage = Object.fromEntries(input.admissions.map((admission) => {
        const behavioral = admission.details["behavioral"] as BehavioralDetails | undefined;
        const disposition = behavioral?.ran !== true
          ? "NOT_READY"
          : behavioral.conforming === true ? "PASS" : "UNVERIFIED";
        return [admission.language, disposition] as const;
      }));
      return { ...fixture, perLanguage };
    });
    return {
      languages,
      rows,
      equivalentCount: rows.filter((row) =>
        languages.every((language) => row.perLanguage[language] === "PASS")).length,
      totalFixtures: rows.length
    };
  }
}
