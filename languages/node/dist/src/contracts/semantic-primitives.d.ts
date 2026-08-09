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
