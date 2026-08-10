import { sha256 } from "../../../primitives/sha256.js";
import type { ConsumerProjectionPlanFile } from "../../model/consumer-projection-plan.js";
import type { ConsumerApplicationProvider, ConsumerApplicationProviderInput } from "../consumer-application-provider.js";

export function renderPythonProgram(): string {
  return "# GENERATED PURE PROJECTION SEAM. Do not hand-edit.\nfrom scenario_kernel.platform.consumer import main\n\nraise SystemExit(main(__file__))\n";
}

export class PythonConsumerApplicationProvider implements ConsumerApplicationProvider {
  readonly target = "python" as const;

  render(_input: ConsumerApplicationProviderInput): readonly ConsumerProjectionPlanFile[] {
    const content = renderPythonProgram();
    return Object.freeze([{
      relativePath: "python/consumer.generated.py",
      content,
      digest: sha256(content),
      sourcePointers: ["languages/python/src/scenario_kernel/platform/consumer.py"],
      target: "python"
    }]);
  }
}
