using System.Net.Http;
using System.Text.Json.Nodes;

namespace ScenarioKernel.ProjectedConsumer;

public sealed class ObservationSourceClient
{
    private readonly HttpClient _httpClient;

    public ObservationSourceClient(HttpClient httpClient)
    {
        _httpClient = httpClient;
    }

    public async Task<JsonNode?> ReadAsync(Uri source, CancellationToken cancellationToken = default)
    {
        using var response = await _httpClient.GetAsync(source, cancellationToken);
        response.EnsureSuccessStatusCode();
        var content = await response.Content.ReadAsStringAsync(cancellationToken);
        return string.IsNullOrWhiteSpace(content) ? null : JsonNode.Parse(content);
    }
}
