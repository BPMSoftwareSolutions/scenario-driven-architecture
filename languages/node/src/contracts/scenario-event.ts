// Projected from kernel/schemas/scenario-event.schema.json.
export interface ScenarioEvent {
  eventId: string;
  executionAuthorityId: string;
  executionAuthorityVersion?: string;
  executionAuthorityDigest?: string;
}
