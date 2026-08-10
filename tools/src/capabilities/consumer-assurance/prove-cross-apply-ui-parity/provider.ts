import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import { UiParityEvaluator } from "../../../ui-parity/proof/ui-parity-evaluator.js";
import type { ProveCrossApplyUiParityEvidence, ProveCrossApplyUiParityInput } from "./model.js";

export class ProveCrossApplyUiParityProvider implements ResponsibilityProvider<ProveCrossApplyUiParityInput, ProveCrossApplyUiParityEvidence> {
  readonly responsibilityId = "compare-semantic-presentation-and-native-ui-testimony-across-embodiments";
  async execute(input: ProveCrossApplyUiParityInput): Promise<ProveCrossApplyUiParityEvidence> {
    return new UiParityEvaluator().evaluate(input);
  }
}
