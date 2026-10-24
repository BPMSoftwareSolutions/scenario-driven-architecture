export class DeclaredProviderFixture {
  constructor(prefix) {
    this.prefix = prefix;
    this.closed = false;
  }

  readPrefix() {
    return this.prefix;
  }
  invoke(input) {
    if (Array.isArray(input)) {
      return {
        passed: input.every(item => JSON.stringify(item.actual) === JSON.stringify(item.expected)),
        cases: input.map(item => item.caseId)
      };
    }
    return { caseId: input.caseId, actual: input.actual, expected: input.expected };
  }

  close() {
    this.closed = true;
  }
}
