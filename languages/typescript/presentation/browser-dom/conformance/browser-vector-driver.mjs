import { runBrowserUiVectors } from "../../browser/conformance/browser-vector-driver.mjs";
import { emitHtmlStructuralTestimony } from "../runtime/ui-structural-contract.mjs";

export function runHtmlUiVectors(tab, options) {
  return runBrowserUiVectors(tab, { ...options, target: "html", applicationPath: "/html/", emitStructuralTestimony: emitHtmlStructuralTestimony });
}
