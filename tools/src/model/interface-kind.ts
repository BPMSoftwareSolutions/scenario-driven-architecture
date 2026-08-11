export type CanonicalInterfaceKind =
  | "semantic"
  | "cli"
  | "api"
  | "sdk"
  | "ui"
  | "mcp"
  | "agent"
  | "message"
  | "rpc"
  | "other";

export type AdmittedInterfaceKind = CanonicalInterfaceKind | "http";

export function canonicalizeInterfaceKind(kind: AdmittedInterfaceKind): CanonicalInterfaceKind {
  return kind === "http" ? "api" : kind;
}
