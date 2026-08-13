// generated from ui-protocol-binding-model.v1; do not edit
using System.Security.Cryptography;
using System.Text;
namespace ScenarioDriven.Generated;
public static class SdaUiProtocolV3 { public const string ProtocolType = "sda-ui-presentation-ir.v3"; public const string ProtocolSchemaDigest = "sha256:a075cd28d63f51500018549feacca600f2dacb769c06f386c559d9e39b2f8f53"; public static string DigestCanonicalJson(string value) => "sha256:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant(); }
public enum CapabilityCategory { COMPOSITION, CONTENT, INTERACTION, ADAPTATION, ACCESSIBILITY, PROFILE, TOKEN }
public enum EvidenceCapability { ACCESSIBILITY, ADAPTATION, OBSERVATION }
public sealed record UiCapabilityRequirement(string CapabilityId, CapabilityCategory Category, IReadOnlyList<string> SourceRefs, IReadOnlyList<EvidenceCapability> EvidenceRequirements);
public sealed record UiEmbodimentPlanV1(string PlanType, string CanonicalDigest);
