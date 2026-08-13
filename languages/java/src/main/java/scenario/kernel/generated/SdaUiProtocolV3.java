// generated from ui-protocol-binding-model.v1; do not edit
package scenario.kernel.generated;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.List;
public final class SdaUiProtocolV3 {
  public static final String PROTOCOL_TYPE = "sda-ui-presentation-ir.v3";
  public static final String PROTOCOL_SCHEMA_DIGEST = "sha256:a075cd28d63f51500018549feacca600f2dacb769c06f386c559d9e39b2f8f53";
  public enum CapabilityCategory { COMPOSITION, CONTENT, INTERACTION, ADAPTATION, ACCESSIBILITY, PROFILE, TOKEN }
  public enum EvidenceCapability { ACCESSIBILITY, ADAPTATION, OBSERVATION }
  public record UiCapabilityRequirement(String capabilityId, CapabilityCategory category, List<String> sourceRefs, List<EvidenceCapability> evidenceRequirements) {}
  public record UiEmbodimentPlanV1(String planType, String canonicalDigest) {}
  public static String digestCanonicalJson(String value) { try { return "sha256:" + java.util.HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))); } catch (NoSuchAlgorithmException error) { throw new IllegalStateException(error); } }
  private SdaUiProtocolV3() {}
}
