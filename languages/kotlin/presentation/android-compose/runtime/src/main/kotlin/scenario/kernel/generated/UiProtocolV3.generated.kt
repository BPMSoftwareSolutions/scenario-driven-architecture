// generated from ui-protocol-binding-model.v1; do not edit
package scenario.kernel.generated
import java.security.MessageDigest
const val SDA_UI_PROTOCOL_TYPE = "sda-ui-presentation-ir.v3"
const val SDA_UI_PROTOCOL_SCHEMA_DIGEST = "sha256:a075cd28d63f51500018549feacca600f2dacb769c06f386c559d9e39b2f8f53"
enum class CapabilityCategory { COMPOSITION, CONTENT, INTERACTION, ADAPTATION, ACCESSIBILITY, PROFILE, TOKEN }
enum class EvidenceCapability { ACCESSIBILITY, ADAPTATION, OBSERVATION }
data class UiCapabilityRequirement(val capabilityId: String, val category: CapabilityCategory, val sourceRefs: List<String>, val evidenceRequirements: List<EvidenceCapability>)
data class UiEmbodimentPlanV1(val planType: String, val canonicalDigest: String)
fun digestCanonicalJson(value: String): String = "sha256:" + MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it) }
