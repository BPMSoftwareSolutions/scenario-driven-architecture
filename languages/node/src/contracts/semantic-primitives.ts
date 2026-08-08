// Projected from kernel/schemas/semantic-primitives.schema.json.
// semanticId/semanticVersion/digest are string patterns in the schema, not
// objects — represented here as plain `string` rather than wrapper types.

export interface ContractReference {
  contractId: string;
  schemaId?: string;
  version?: string;
  digest?: string;
}

export interface KernelSpecificationReference {
  specificationId: string;
  version: string;
  digest?: string;
}
