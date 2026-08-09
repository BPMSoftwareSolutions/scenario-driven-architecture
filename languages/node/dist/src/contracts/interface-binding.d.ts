export type InterfaceKind = "semantic" | "cli" | "http" | "sdk" | "ui" | "mcp" | "agent" | "message" | "rpc" | "other";
export interface InterfaceBinding {
    interfaceId: string;
    scenarioIds: string[];
    kind?: InterfaceKind;
}
