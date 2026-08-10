namespace ScenarioKernelWpf;

public partial class MainWindow
{
    public MainWindow()
    {
        InitializeComponent();
        DataContext = new MainViewModel();
    }

    private async void LoadLiveObservationsClick(object sender, System.Windows.RoutedEventArgs e)
    {
        if (DataContext is not MainViewModel viewModel) return;
        await viewModel.LoadLiveObservationsAsync(new Uri("https://localhost/observations"));
    }

    private async void RunConsumerClick(object sender, System.Windows.RoutedEventArgs e)
    {
        if (DataContext is not MainViewModel viewModel) return;
        await viewModel.RunDefaultScenarioAsync();
    }
}
