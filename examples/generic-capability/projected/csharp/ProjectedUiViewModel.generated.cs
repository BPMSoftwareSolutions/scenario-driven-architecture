// GENERATED PURE PROJECTION SEAM. Do not hand-edit.
#nullable enable
using System.IO;
using ScenarioKernel.Wpf;

namespace Sda.ProjectedConsumer;

public sealed class ProjectedUiViewModel : AuthorityBackedViewModel
{
    public ProjectedUiViewModel()
        : base(
            Path.Combine(AppContext.BaseDirectory, "authority", "application-binding.csharp.json"),
            Path.Combine(AppContext.BaseDirectory, "authority", "ui-authority.csharp.json"))
    {
    }
}
