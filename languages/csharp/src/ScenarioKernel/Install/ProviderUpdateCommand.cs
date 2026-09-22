using System.Text.Json.Nodes;

namespace ScenarioKernel.Install;

/// <summary>
/// One command updates a provider binding end to end through the same declared
/// lifecycle as <see cref="ProviderAddCommand"/>: author the declared change
/// through the installed declared read (<c>provider set</c>), prepare a declared
/// change request, run the lifecycle (dry run, from-transaction preflight,
/// install) and verify the installed route with a live invocation.
///
/// Update semantics are the declared revision, never an in-place edit. The
/// change document names the binding version it supersedes
/// (<c>supersedes.bindingId</c>) and mints a new binding identity, so the
/// installed change is a new version with a relink while the prior version's
/// rows, credential authorities and history stay retained. A document without a
/// supersession record, or one that reuses the superseded binding id, is refused
/// before anything is authored or written.
/// </summary>
public static class ProviderUpdateCommand
{
    public const string Help = """
        SideFX provider update (resolver 0)
        Update a provider binding end to end through the declared lifecycle.

          ScenarioKernel.exe provider update --input <spec.json|@file|-> [options]

        The document is the same provider-binding-change.v1 contract as
        `provider add`, with one addition: `supersedes.bindingId` names the binding
        version this change replaces.

          "supersedes": { "bindingId": "<previous binding id>", "routeId": "<previous route id>" }

        The new change must mint a new bindingId; an in-place revision of the
        superseded binding is refused. The prior version, its credential
        authorities and its history stay retained by the declared installer, and
        the credential block carried by the document is preserved as data.

        Stages (each reported):
          author      the declared provider set read validates the change document
                      against the outcome contract and the observed sample and
                      mints the endpoint authority content address; a HELD result
                      installs nothing.
          prepare     resolve the declared installer and contracts, pin its authority
                      digest, and bind the change document as a JSON parameter.
          dry-run     the declared change runs uncommitted (ROLLBACK); the result sets
                      prove the appended route, the contract and the slots.
          preflight   invoke-from-transaction.mjs invokes the target capability
                      from the uncommitted change.
          install     the same declared change commits after restoring its guards.
          verify      the installed capability is invoked live and its provider
                      testimony reported.

        Options:
          --input FILE        the change document; @file, - for stdin, or inline JSON
          --estate DIR        estate root (default: current directory)
          --sda-root DIR      SDA checkout holding the lifecycle runners
                              (default: SDA_ROOT, else <estate>/../scenario-driven-architecture)
          --workspace DIR     change/request output (default: %TEMP%\sfx\provider-update)
          --config FILE       runtime configuration shared by every lifecycle stage
          --dry-run           stop after the lifecycle preflight; install nothing
          --timeout MS        per lifecycle command bound (default 600000)
          --json              machine-readable stage report
          --help, -h          Show this help
        """;

    public static Task<int> RunAsync(string[] argv, TextWriter stdout, TextWriter stderr) =>
        ProviderAddCommand.RunVerbAsync(argv, stdout, stderr, ProviderAddCommand.UpdateVerb, Help);

    internal static Task<JsonObject> ExecuteAsync(JsonObject options, TextWriter stderr,
        ProviderAddCommand.Dependencies dependencies) =>
        ProviderAddCommand.ExecuteForVerbAsync(options, stderr, dependencies, ProviderAddCommand.UpdateVerb);
}
