param([Parameter(ValueFromRemainingArguments=$true)][string[]]$rest)

# Resolver-0 process carrier. No command vocabulary or capability meaning is
# interpreted here. Records describe process boundaries, never argv or secrets.
$taskEntryWall = [DateTime]::Now
$taskClock = [Diagnostics.Stopwatch]::StartNew()
$taskStartup = [Math]::Max([double]0, ($taskEntryWall.ToUniversalTime() - (Get-Process -Id $PID).StartTime.ToUniversalTime()).TotalMilliseconds)
$taskOrigin = 'powershell-process-creation'
$taskCmdTime = [TimeSpan]::Zero
if ($env:SFX_CLI_START_TIME -and [TimeSpan]::TryParse($env:SFX_CLI_START_TIME.Trim(), [ref]$taskCmdTime)) {
    $taskStartup = ($taskEntryWall.TimeOfDay - $taskCmdTime).TotalMilliseconds
    if ($taskStartup -lt 0) { $taskStartup += [TimeSpan]::FromDays(1).TotalMilliseconds }
    $taskOrigin = 'cmd-entry-clock-10ms'
}
# Consume the origin once; a nested sfx invocation must establish its own clock.
$taskPriorOrigin = $env:SFX_CLI_START_TIME
Remove-Item Env:SFX_CLI_START_TIME -ErrorAction SilentlyContinue
function Write-Timing($spanId, $parent, $phase, $status, $start, $duration, $self) {
    $taskRecord = [ordered]@{
        observationType = 'command-timing.v1'; clockDomain = 'launcher'; processId = $PID
        spanId = $spanId; parentSpanId = $parent; phase = $phase; status = $status
        clockOrigin = $taskOrigin; startedMilliseconds = [Math]::Round($start, 3)
        elapsedMilliseconds = [Math]::Round($taskStartup + $taskClock.Elapsed.TotalMilliseconds, 3)
        durationMilliseconds = [Math]::Round($duration, 3); selfMilliseconds = [Math]::Round($self, 3)
    }
    [Console]::Error.WriteLine('SFX_TIMING ' + (ConvertTo-Json -InputObject $taskRecord -Compress))
}
$taskExit = 4
$taskNativeDuration = 0.0
$taskPushed = $false
Write-Timing 'launcher' $null 'launcher-command' 'started' 0 0 0
Write-Timing 'startup' 'launcher' 'shell-startup' 'completed' 0 $taskStartup $taskStartup
try {
    $taskConfigPath = Join-Path (Get-Location) 'sfx.config.json'
    $taskConfigStart = $taskStartup + $taskClock.Elapsed.TotalMilliseconds
    Write-Timing 'selection' 'launcher' 'delivery-selection' 'started' $taskConfigStart 0 0
    try {
        if (-not (Test-Path -LiteralPath $taskConfigPath)) { throw 'SFX_CONFIG_NOT_FOUND: Run sfx from an estate containing sfx.config.json.' }
        $taskConfig = Get-Content -LiteralPath $taskConfigPath -Raw | ConvertFrom-Json
        $taskDelivery = $taskConfig.deliveries.'database-memory'
        if (-not $taskDelivery.command -or -not $taskDelivery.cwd) { throw 'SFX_DELIVERY_NOT_CONFIGURED' }
        # The manifest supplies interpreter arguments for Node/Python as well as
        # the executable C# target. The human carrier replaces only envelope mode.
        $taskEntryArgs = @($taskDelivery.args | Where-Object { $_ -ne '--stdin-envelope' })
        if ($taskEntryArgs.Count -eq 0) { $taskEntryArgs = @('--config', 'kernel-host.json') }
        Push-Location -LiteralPath $taskDelivery.cwd
        $taskPushed = $true
    } finally {
        $taskDuration = $taskStartup + $taskClock.Elapsed.TotalMilliseconds - $taskConfigStart
        Write-Timing 'selection' 'launcher' 'delivery-selection' 'ended' $taskConfigStart $taskDuration $taskDuration
    }
    $taskNativeStart = $taskStartup + $taskClock.Elapsed.TotalMilliseconds
    Write-Timing 'native' 'launcher' 'native-process' 'started' $taskNativeStart 0 0
    try {
        & $taskDelivery.command @taskEntryArgs @rest
        $taskExit = $LASTEXITCODE
    } finally {
        $taskNativeDuration = $taskStartup + $taskClock.Elapsed.TotalMilliseconds - $taskNativeStart
        Write-Timing 'native' 'launcher' 'native-process' 'ended' $taskNativeStart $taskNativeDuration $taskNativeDuration
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    $taskExit = 4
} finally {
    if ($taskPushed) { Pop-Location }
    if ($null -ne $taskPriorOrigin) { $env:SFX_CLI_START_TIME = $taskPriorOrigin }
    $taskTotal = $taskStartup + $taskClock.Elapsed.TotalMilliseconds
    $taskSelf = [Math]::Max([double]0, $taskTotal - $taskStartup - $taskDuration - $taskNativeDuration)
    $taskStatus = if ($taskExit -eq 0) { 'completed' } else { 'failed' }
    Write-Timing 'launcher' $null 'launcher-command' $taskStatus 0 $taskTotal $taskSelf
}
exit $taskExit
