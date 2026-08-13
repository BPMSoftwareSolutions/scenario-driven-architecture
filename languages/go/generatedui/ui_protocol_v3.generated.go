// Code generated from ui-protocol-binding-model.v1; DO NOT EDIT.
package generatedui
import ("crypto/sha256"; "encoding/hex")
const ProtocolType = "sda-ui-presentation-ir.v3"
const ProtocolSchemaDigest = "sha256:a075cd28d63f51500018549feacca600f2dacb769c06f386c559d9e39b2f8f53"
type CapabilityCategory string
const ( CapabilityCategoryCOMPOSITION CapabilityCategory = "COMPOSITION"; CapabilityCategoryCONTENT CapabilityCategory = "CONTENT"; CapabilityCategoryINTERACTION CapabilityCategory = "INTERACTION"; CapabilityCategoryADAPTATION CapabilityCategory = "ADAPTATION"; CapabilityCategoryACCESSIBILITY CapabilityCategory = "ACCESSIBILITY"; CapabilityCategoryPROFILE CapabilityCategory = "PROFILE"; CapabilityCategoryTOKEN CapabilityCategory = "TOKEN")
type EvidenceCapability string
const ( EvidenceCapabilityACCESSIBILITY EvidenceCapability = "ACCESSIBILITY"; EvidenceCapabilityADAPTATION EvidenceCapability = "ADAPTATION"; EvidenceCapabilityOBSERVATION EvidenceCapability = "OBSERVATION")
type UiCapabilityRequirement struct { CapabilityID string; Category CapabilityCategory; SourceRefs []string; EvidenceRequirements []EvidenceCapability }
type UiEmbodimentPlanV1 struct { PlanType string; CanonicalDigest string }
func DigestCanonicalJSON(value string) string { sum := sha256.Sum256([]byte(value)); return "sha256:" + hex.EncodeToString(sum[:]) }
