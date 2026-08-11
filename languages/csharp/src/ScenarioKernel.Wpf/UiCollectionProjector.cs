using System.Collections.ObjectModel;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Wpf;

public sealed class UiCollectionProjector
{
    private readonly IReadOnlyDictionary<string, UiStateBinding> _stateBindings;

    public UiCollectionProjector(IEnumerable<UiCollection> definitions, IEnumerable<UiStateBinding> stateBindings)
    {
        Definitions = definitions.ToArray();
        _stateBindings = stateBindings.ToDictionary(value => value.StateId, StringComparer.Ordinal);
        Collections = Definitions.ToDictionary(value => value.CollectionId, _ => new ObservableCollection<AuthorityRow>(), StringComparer.Ordinal);
    }

    public IReadOnlyList<UiCollection> Definitions { get; }
    public IReadOnlyDictionary<string, UiStateBinding> StateBindings => _stateBindings;
    public IReadOnlyDictionary<string, ObservableCollection<AuthorityRow>> Collections { get; }

    public void Project(JsonNode? outcome)
    {
        foreach (var definition in Definitions)
        {
            var collection = Collections[definition.CollectionId];
            collection.Clear();
            if (UiStateStore.AtPath(outcome, _stateBindings[definition.StateId].Path) is not JsonArray rows) continue;
            foreach (var row in rows)
            {
                var values = definition.Fields.ToDictionary(
                    field => field.FieldId,
                    field => Display(UiStateStore.AtPath(row, field.Path)),
                    StringComparer.Ordinal);
                collection.Add(new AuthorityRow(values));
            }
        }
    }

    private static string Display(JsonNode? value) => value switch
    {
        null => string.Empty, JsonValue scalar => scalar.ToString(), _ => value.ToJsonString()
    };
}
