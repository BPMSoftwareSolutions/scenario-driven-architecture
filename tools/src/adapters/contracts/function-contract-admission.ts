import type { ContractReference } from "../../model/semantic-model.js";
import type { ContractAdmissionPort } from "../../ports/capability-ports.js";

export type ContractPredicate = (value: unknown) => boolean;

export class FunctionContractAdmission implements ContractAdmissionPort {
  constructor(private readonly predicates: ReadonlyMap<string, ContractPredicate>) {}

  async admit(contract: ContractReference, value: unknown): Promise<unknown> {
    const predicate = this.predicates.get(contract.contractId);
    if (!predicate) throw new Error(`No contract admission provider for '${contract.contractId}'.`);
    if (!predicate(value)) throw new Error(`Value was rejected by '${contract.contractId}'.`);
    return value;
  }
}
