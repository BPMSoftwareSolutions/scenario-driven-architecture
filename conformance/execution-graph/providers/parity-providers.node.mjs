// Declared graph providers for the for-each parity fixture. Bound by
// providerProfileId through a capability Port configuration.
export async function foldBody(element) {
  return { outcomeValue: { caseId: element.caseId, actual: element.actual, expected: element.expected } };
}

export async function compare(results) {
  return {
    outcomeValue: {
      passed: results.every((item) => JSON.stringify(item.actual) === JSON.stringify(item.expected)),
      cases: results.map((item) => item.caseId)
    }
  };
}
