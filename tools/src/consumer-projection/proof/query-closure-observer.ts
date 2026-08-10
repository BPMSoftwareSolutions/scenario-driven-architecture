import { satisfies, valueAt, type ConsumerAssertion } from "./assertion-evaluator.js";
import type { JsonRecord } from "../model/consumer-workspace-facts.js";

export interface QueryObservationFact {
  readonly queryId: string;
  readonly fixtureId: string;
  readonly params: JsonRecord;
  readonly result: unknown;
  readonly assertions: readonly ConsumerAssertion[];
}

export interface QueryClosureEvidence extends JsonRecord {
  readonly conformanceType: "consumer-query-catalog-conformance.v1";
  readonly catalogId: string;
  readonly projectionTarget: "node";
  readonly coverage: JsonRecord;
  readonly queries: readonly JsonRecord[];
  readonly disposition: "ALL_IMPLEMENTED_QUERIES_OBSERVED" | "QUERY_CATALOG_GAP";
}

export class QueryClosureObserver {
  observe(catalog: JsonRecord, facts: readonly QueryObservationFact[]): QueryClosureEvidence {
    const observations = facts.map((fact): JsonRecord => {
      const assertions = fact.assertions.map((assertion) => {
        const actual = valueAt(fact.result, assertion.path);
        return { path: assertion.path, operator: assertion.operator, expected: assertion.value, actual: actual ?? null, satisfied: satisfies(actual, assertion) };
      });
      return {
        queryId: fact.queryId,
        fixtureId: fact.fixtureId,
        params: fact.params,
        result: fact.result,
        assertions,
        disposition: assertions.every((assertion) => assertion.satisfied) ? "OBSERVED" : "NOT_OBSERVED"
      };
    });
    const queries = Array.isArray(catalog.queries) ? catalog.queries as readonly JsonRecord[] : [];
    const implemented = queries.filter((query) => query.status === "IMPLEMENTED");
    const observedIds = new Set(observations.filter((item) => item.disposition === "OBSERVED").map((item) => String(item.queryId)));
    const complete = observations.every((item) => item.disposition === "OBSERVED") && implemented.every((query) => observedIds.has(String(query.queryId)));
    return Object.freeze({
      conformanceType: "consumer-query-catalog-conformance.v1",
      catalogId: String(catalog.catalogId),
      projectionTarget: "node",
      coverage: { declared: queries.length, implemented: implemented.length, observed: implemented.filter((query) => observedIds.has(String(query.queryId))).length },
      queries: observations,
      disposition: complete ? "ALL_IMPLEMENTED_QUERIES_OBSERVED" : "QUERY_CATALOG_GAP"
    });
  }
}
