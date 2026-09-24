export interface GraphSymbolTable {
    readonly canonicalGraphDigest: string;
    readonly cells: readonly string[];
    readonly edges: readonly string[];
    readonly ports: readonly string[];
    readonly groups: readonly string[];
}
export interface GraphSymbolTableDerivation {
    readonly table: GraphSymbolTable;
    readonly tableDigest: string;
}
export declare function graphSymbolTable(projection: unknown, canonicalGraphDigest: string | null | undefined): GraphSymbolTableDerivation;
