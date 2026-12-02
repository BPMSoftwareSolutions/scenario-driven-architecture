namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The delivery transport's ground: what it reads before any declared read, and
/// so before the CLI invocation contract is resolved. Like the boot's one fixed
/// ground read, these values cannot be read from the authority they lead to.
/// Every kernel proves them equal to the declared contract's <c>transport</c>
/// member; the in-session admission of a delivery is the contract's own.
/// </summary>
public static class DeliveryTransport
{
    public const string DeliveryType = "sfx-command-delivery.v1";
    public const string ObservationMember = "observation";
    public const string EnvelopeIdMember = "envelopeId";
    public const string EnvelopeIdPattern = "^[A-Za-z0-9._:-]{1,128}$";

    /// <summary>
    /// The ground as the contract's transport member names it: the entry every
    /// kernel offers, so each is held to the declared contract by one suite.
    /// </summary>
    public static System.Text.Json.Nodes.JsonObject TransportGround() => new()
    {
        ["deliveryType"] = DeliveryType,
        ["observationMember"] = ObservationMember,
        ["envelopeIdMember"] = EnvelopeIdMember,
        ["envelopeIdPattern"] = EnvelopeIdPattern
    };
}
