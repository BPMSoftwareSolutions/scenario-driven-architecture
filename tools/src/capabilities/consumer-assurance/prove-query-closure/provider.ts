import { QueryClosureObserver } from "../../../consumer-projection/proof/query-closure-observer.js";
import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { ProveQueryClosureEvidence, ProveQueryClosureInput } from "./model.js";
export class ProveQueryClosureProvider implements ResponsibilityProvider<ProveQueryClosureInput, ProveQueryClosureEvidence> {
  readonly responsibilityId = "evaluate-declared-consumer-queries-against-observations";
  async execute(input: ProveQueryClosureInput): Promise<ProveQueryClosureEvidence> { return new QueryClosureObserver().observe(input.catalog, input.observations); }
}
