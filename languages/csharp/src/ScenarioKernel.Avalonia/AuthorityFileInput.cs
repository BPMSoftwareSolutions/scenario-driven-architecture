using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows.Input;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Data;
using Avalonia.Interactivity;
using Avalonia.Layout;
using Avalonia.Platform.Storage;

namespace ScenarioKernel.Avalonia;

/// <summary>Native Avalonia realization of framework-neutral file-selection intent.</summary>
public sealed class AuthorityFileInput : Button
{
    public static readonly StyledProperty<string> SerializedDocumentProperty =
        AvaloniaProperty.Register<AuthorityFileInput, string>(nameof(SerializedDocument), string.Empty, defaultBindingMode: BindingMode.TwoWay);
    public static readonly StyledProperty<string> AcceptedFileTypesProperty =
        AvaloniaProperty.Register<AuthorityFileInput, string>(nameof(AcceptedFileTypes), ".docx,.pdf");
    public static readonly StyledProperty<ICommand?> CommitCommandProperty =
        AvaloniaProperty.Register<AuthorityFileInput, ICommand?>(nameof(CommitCommand));

    public string SerializedDocument { get => GetValue(SerializedDocumentProperty); set => SetValue(SerializedDocumentProperty, value); }
    public string AcceptedFileTypes { get => GetValue(AcceptedFileTypesProperty); set => SetValue(AcceptedFileTypesProperty, value); }
    public ICommand? CommitCommand { get => GetValue(CommitCommandProperty); set => SetValue(CommitCommandProperty, value); }

    public AuthorityFileInput()
    {
        Content = "Choose document…";
        HorizontalContentAlignment = HorizontalAlignment.Left;
        Padding = new Thickness(12, 9, 12, 9);
        Click += SelectFile;
    }

    private async void SelectFile(object? sender, RoutedEventArgs args)
    {
        var topLevel = TopLevel.GetTopLevel(this);
        if (topLevel?.StorageProvider is not { } storageProvider) return;
        var extensions = AcceptedFileTypes.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        var patterns = extensions.Select(value => value.StartsWith('.') ? $"*{value}" : value).ToArray();
        var files = await storageProvider.OpenFilePickerAsync(new FilePickerOpenOptions
        {
            Title = "Choose a source document",
            AllowMultiple = false,
            FileTypeFilter = new[] { new FilePickerFileType("Admitted documents") { Patterns = patterns.Length == 0 ? new[] { "*.docx", "*.pdf" } : patterns } }
        });
        var file = files.SingleOrDefault();
        if (file is null) return;
        await using var stream = await file.OpenReadAsync();
        using var buffer = new MemoryStream();
        await stream.CopyToAsync(buffer);
        var extension = Path.GetExtension(file.Name).ToLowerInvariant();
        var mediaType = extension == ".docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            : extension == ".pdf" ? "application/pdf" : "application/octet-stream";
        var payload = new JsonObject
        {
            ["fileName"] = file.Name,
            ["mediaType"] = mediaType,
            ["contentBase64"] = Convert.ToBase64String(buffer.ToArray())
        };
        SerializedDocument = payload.ToJsonString(new JsonSerializerOptions { WriteIndented = false });
        Content = file.Name;
        if (CommitCommand?.CanExecute(null) == true) CommitCommand.Execute(null);
    }
}
