import type { ExecutionObservation, ExecutionObservationPort } from "../../ports/capability-ports.js";

export class InMemoryExecutionObserver implements ExecutionObservationPort {
  readonly observations: ExecutionObservation[] = [];

  observe(observation: ExecutionObservation): void {
    this.observations.push(observation);
  }
}
