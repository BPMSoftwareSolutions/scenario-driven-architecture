import type { PublishedImplementationEvidence } from "../publish-implementation-evidence/model.js";
import { isNonEmptyString, isRecord } from "../../../conformance/model/runtime-contracts.js";
import { isPublishedImplementationEvidence } from "../publish-implementation-evidence/model.js";
export interface CanonicalFixtureIdentity { readonly fixtureId: string; readonly label: string }
export interface CrossLanguageEquivalenceInput { readonly admissions: readonly PublishedImplementationEvidence[]; readonly fixtures: readonly CanonicalFixtureIdentity[] }
export interface CrossLanguageRow { readonly fixtureId: string; readonly label: string; readonly perLanguage: Readonly<Record<string, "PASS" | "UNVERIFIED" | "NOT_READY">> }
export interface CrossLanguageEquivalenceEvidence { readonly languages: readonly string[]; readonly rows: readonly CrossLanguageRow[]; readonly equivalentCount: number; readonly totalFixtures: number }
function isFixture(value: unknown): value is CanonicalFixtureIdentity {
  return isRecord(value) && isNonEmptyString(value["fixtureId"]) && isNonEmptyString(value["label"]);
}

function isEquivalenceRow(value: unknown): value is CrossLanguageRow {
  return isRecord(value) &&
    isNonEmptyString(value["fixtureId"]) &&
    isNonEmptyString(value["label"]) &&
    isRecord(value["perLanguage"]) &&
    Object.values(value["perLanguage"]).every((item) => ["PASS", "UNVERIFIED", "NOT_READY"].includes(String(item)));
}

export const isCrossLanguageEquivalenceInput = (value: unknown): value is CrossLanguageEquivalenceInput =>
  isRecord(value) &&
  Array.isArray(value["admissions"]) && value["admissions"].every(isPublishedImplementationEvidence) &&
  Array.isArray(value["fixtures"]) && value["fixtures"].every(isFixture);

export const isCrossLanguageEquivalenceEvidence = (value: unknown): value is CrossLanguageEquivalenceEvidence =>
  isRecord(value) &&
  Array.isArray(value["languages"]) && value["languages"].every(isNonEmptyString) &&
  Array.isArray(value["rows"]) && value["rows"].every(isEquivalenceRow) &&
  Number.isInteger(value["equivalentCount"]) && Number(value["equivalentCount"]) >= 0 &&
  Number.isInteger(value["totalFixtures"]) && Number(value["totalFixtures"]) >= 0;
