param(
    [ValidateSet('Debug', 'Release')][string]$Configuration = 'Release',
    [string]$Filter = ''
)

$ErrorActionPreference = 'Stop'
$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..\..')
Set-Location $repoRoot

# Clear stale MSBuild/compiler servers so the run cannot wait on locks.
dotnet build-server shutdown 2>&1 | Out-Null
$env:MSBUILDDISABLENODEREUSE = '1'

$arguments = @(
    'test',
    'languages\csharp\tests\ScenarioKernel.ConformanceTests\ScenarioKernel.ConformanceTests.csproj',
    '-c', $Configuration,
    '--logger', 'console;verbosity=normal'
)
if ($Filter -ne '') { $arguments += @('--filter', $Filter) }

Write-Host "dotnet $($arguments -join ' ')" -ForegroundColor Cyan
Write-Host 'Output streams per test; no pipe buffering. Ctrl+C leaves a partial run.' -ForegroundColor DarkGray

& dotnet @arguments
exit $LASTEXITCODE
