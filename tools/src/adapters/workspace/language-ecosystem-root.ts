import path from "node:path";

const IMPLEMENTATION_ECOSYSTEMS: Readonly<Record<string, string>> = Object.freeze({
  node: "typescript"
});

export function languageEcosystemId(languageOrTarget: string): string {
  return IMPLEMENTATION_ECOSYSTEMS[languageOrTarget] ?? languageOrTarget;
}

export function languageEcosystemRoot(repositoryRoot: string, languageOrTarget: string): string {
  return path.join(repositoryRoot, "languages", languageEcosystemId(languageOrTarget));
}
