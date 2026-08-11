import { runBrowserUiVectors } from "../../browser/conformance/browser-vector-driver.mjs";
import { emitReactStructuralTestimony } from "../runtime/ui-structural-contract.mjs";

export function runReactUiVectors(tab, options) {
  return runBrowserUiVectors(tab, { ...options, target: "react", applicationPath: "/react/", emitStructuralTestimony: emitReactStructuralTestimony });
}
