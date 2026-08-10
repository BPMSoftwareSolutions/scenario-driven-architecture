"use strict";

const { evaluateWorkspacePlacement } = require("./evaluates-workspace-placement");
const { evaluateSpecificationConformance } = require("./evaluates-specification-conformance");
const { evaluateSchemaFamilyIntegrity, evaluateExecutionVectorAdmission } = require("./evaluates-canonical-authority");
const { evaluateLanguageDeclaration } = require("./evaluates-language-declaration");
const { evaluateShapeConformance } = require("./evaluates-shape-conformance");
const { evaluateExecutionConformance } = require("./evaluates-execution-conformance");
const { evaluateAuthorityConformance } = require("./evaluates-authority-conformance");
const { evaluateBehavioralConformance } = require("./evaluates-behavioral-conformance");
const { evaluateExecutionClosure } = require("./evaluates-execution-closure");
const { determineImplementationOrigin } = require("../../artifacts/tools/dist/adapters/projection/determines-implementation-origin.cjs");

/**
 * Consumes every independent evaluator and answers one deterministic
 * question: is this language ADMITTED or BLOCKED, and on exactly which
 * proof obligations.
 *
 * Evaluation is never gated — every tier above always runs and reports
 * regardless of any other tier's outcome, so a FAIL in one obligation never
 * hides the state of the others. Only this admission VERDICT is
 * conjunctive: ADMITTED requires every obligation to be PASS.
 *
 * FAIL and NOT_READY are kept distinct. FAIL means the obligation was
 * checked and disproven. NOT_READY means it couldn't be checked at all —
 * e.g. behavioral conformance when the language's toolchain (dotnet, for
 * csharp) isn't on PATH, so an environment gap doesn't masquerade as a
 * code defect. Both block ADMITTED, but only FAIL obligations appear in
 * blockingObligations — NOT_READY obligations appear separately in
 * notReadyObligations, since "disproven" and "not yet checkable" are
 * different facts and collapsing them would lose the distinction that
 * makes this report useful.
 */
/**
 * implementationOrigin (HAND_AUTHORED / PROJECTED / MIXED / UNKNOWN,
 * computed by determineImplementationOrigin from each semanticObject's
 * real embodiment.sourceRef) is attached below purely as reporting
 * metadata. It never appears in obligations/blockingObligations/
 * notReadyObligations and never affects admissionDisposition — origin
 * and correctness are orthogonal questions. Whether a PROJECTED origin
 * should ever inform or gate admission is a real decision for whoever
 * owns this project to make deliberately later; defaulting it in here
 * would decide that question by omission.
 */
function evaluateAdmission(obligation) {
  const workspacePlacement = evaluateWorkspacePlacement();
  const kernelSpecification = evaluateSpecificationConformance();
  const schemaFamily = evaluateSchemaFamilyIntegrity();
  const executionVector = evaluateExecutionVectorAdmission();
  const languageDeclaration = evaluateLanguageDeclaration(obligation);
  const shape = evaluateShapeConformance(obligation);
  const execution = evaluateExecutionConformance(obligation);
  const authority = evaluateAuthorityConformance(obligation);
  const behavioral = evaluateBehavioralConformance(obligation);
  const executionClosure = evaluateExecutionClosure(obligation);

  const obligations = [
    {
      id: "workspace-placement",
      group: "WORKSPACE GOVERNANCE",
      label: "Workspace Placement",
      disposition: workspacePlacement.conforming ? "PASS" : "FAIL"
    },
    {
      id: "kernel-specification",
      group: "CANONICAL AUTHORITY",
      label: "Kernel Specification",
      disposition: kernelSpecification.valid ? "PASS" : "FAIL"
    },
    {
      id: "schema-family",
      group: "CANONICAL AUTHORITY",
      label: "Schema Family",
      disposition: schemaFamily.valid ? "PASS" : "FAIL"
    },
    {
      id: "execution-vector",
      group: "CANONICAL AUTHORITY",
      label: "Execution Vector",
      disposition: executionVector.valid ? "PASS" : "FAIL"
    },
    {
      id: "binding-manifest",
      group: "LANGUAGE DECLARATION",
      label: "Binding Manifest",
      disposition: languageDeclaration.bindingValid ? "PASS" : "FAIL"
    },
    {
      id: "conformance-claim",
      group: "LANGUAGE DECLARATION",
      label: "Conformance Claim",
      disposition: languageDeclaration.conformanceClaimValid ? "PASS" : "FAIL"
    },
    {
      id: "shape-conformance",
      group: "IMPLEMENTATION PROOF",
      label: "Shape Conformance",
      disposition: shape.conforming ? "PASS" : "FAIL"
    },
    {
      id: "execution-conformance",
      group: "IMPLEMENTATION PROOF",
      label: "Execution Conformance",
      disposition: execution.conforming ? "PASS" : "FAIL"
    },
    {
      id: "authority-conformance",
      group: "IMPLEMENTATION PROOF",
      label: "Authority Conformance",
      disposition: authority.conforming ? "PASS" : "FAIL"
    },
    {
      id: "behavioral-conformance",
      group: "IMPLEMENTATION PROOF",
      label: "Behavioral Conformance",
      disposition: !behavioral.ran ? "NOT_READY" : behavioral.conforming ? "PASS" : "FAIL"
    },
    {
      id: "execution-closure",
      group: "IMPLEMENTATION PROOF",
      label: "Execution Closure",
      disposition: !executionClosure.ran ? "NOT_READY" : executionClosure.conforming ? "PASS" : "FAIL"
    }
  ];

  const blockingObligations = obligations.filter((o) => o.disposition === "FAIL").map((o) => o.id);
  const notReadyObligations = obligations.filter((o) => o.disposition === "NOT_READY").map((o) => o.id);
  const admissionDisposition =
    blockingObligations.length === 0 && notReadyObligations.length === 0 ? "ADMITTED" : "BLOCKED";
  const implementationOrigin = determineImplementationOrigin(obligation);

  return {
    language: obligation.language,
    implementationId: obligation.binding.implementationId,
    evaluationDisposition: "COMPLETE",
    admissionDisposition,
    implementationOrigin,
    obligations,
    blockingObligations,
    notReadyObligations,
    details: {
      workspacePlacement,
      kernelSpecification,
      schemaFamily,
      executionVector,
      languageDeclaration,
      shape,
      execution,
      authority,
      behavioral,
      executionClosure
    }
  };
}

module.exports = { evaluateAdmission };
