using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using Microsoft.Win32;

namespace ScenarioKernel.Wpf;

/// <summary>Native WPF realization of framework-neutral file-selection intent.</summary>
public sealed class AuthorityFileInput : Button
{
    public static readonly DependencyProperty SerializedDocumentProperty = DependencyProperty.Register(
        nameof(SerializedDocument), typeof(string), typeof(AuthorityFileInput),
        new FrameworkPropertyMetadata(string.Empty, FrameworkPropertyMetadataOptions.BindsTwoWayByDefault, (_, _) => { }));

    public static readonly DependencyProperty AcceptedFileTypesProperty = DependencyProperty.Register(
        nameof(AcceptedFileTypes), typeof(string), typeof(AuthorityFileInput), new PropertyMetadata(".docx,.pdf"));

    public static readonly DependencyProperty CommitCommandProperty = DependencyProperty.Register(
        nameof(CommitCommand), typeof(ICommand), typeof(AuthorityFileInput), new PropertyMetadata(null));

    public string SerializedDocument { get => (string)GetValue(SerializedDocumentProperty); set => SetValue(SerializedDocumentProperty, value); }
    public string AcceptedFileTypes { get => (string)GetValue(AcceptedFileTypesProperty); set => SetValue(AcceptedFileTypesProperty, value); }
    public ICommand? CommitCommand { get => (ICommand?)GetValue(CommitCommandProperty); set => SetValue(CommitCommandProperty, value); }

    public AuthorityFileInput()
    {
        Content = "Choose document…";
        HorizontalContentAlignment = HorizontalAlignment.Left;
        Padding = new Thickness(12, 9, 12, 9);
        Click += SelectFile;
    }

    private void SelectFile(object sender, RoutedEventArgs args)
    {
        var extensions = AcceptedFileTypes.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        var patterns = extensions.Select(value => value.StartsWith('.') ? $"*{value}" : value).ToArray();
        var dialog = new OpenFileDialog
        {
            Title = "Choose a source document",
            Filter = patterns.Length == 0 ? "Documents|*.docx;*.pdf" : $"Admitted documents|{string.Join(';', patterns)}",
            Multiselect = false,
            CheckFileExists = true
        };
        if (dialog.ShowDialog(Window.GetWindow(this)) != true) return;
        var extension = Path.GetExtension(dialog.FileName).ToLowerInvariant();
        var mediaType = extension == ".docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            : extension == ".pdf" ? "application/pdf" : "application/octet-stream";
        var payload = new JsonObject
        {
            ["fileName"] = Path.GetFileName(dialog.FileName),
            ["mediaType"] = mediaType,
            ["contentBase64"] = Convert.ToBase64String(File.ReadAllBytes(dialog.FileName))
        };
        SerializedDocument = payload.ToJsonString(new JsonSerializerOptions { WriteIndented = false });
        Content = Path.GetFileName(dialog.FileName);
        GetBindingExpression(SerializedDocumentProperty)?.UpdateSource();
        if (CommitCommand?.CanExecute(null) == true) CommitCommand.Execute(null);
    }
}
