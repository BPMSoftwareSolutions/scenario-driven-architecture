param([Parameter(ValueFromRemainingArguments=$true)][string[]]$rest)

if ($null -eq $rest) { $rest = @() }

# Process/argv carrier. Capability meaning and timing presentation policy remain
# in the selected kernel's authority. Traces never contain argv or bodies.
$taskEntryWall = [DateTime]::Now
$taskClock = [Diagnostics.Stopwatch]::StartNew()
$taskStartup = [Math]::Max([double]0, ($taskEntryWall.ToUniversalTime() - (Get-Process -Id $PID).StartTime.ToUniversalTime()).TotalMilliseconds)
$taskOrigin = 'powershell-process-creation'
$taskCmdTime = [TimeSpan]::Zero
$taskFromCmd = [bool]$env:SFX_CLI_START_TIME
if ($taskFromCmd -and [TimeSpan]::TryParse($env:SFX_CLI_START_TIME.Trim(), [ref]$taskCmdTime)) {
    $taskStartup = ($taskEntryWall.TimeOfDay - $taskCmdTime).TotalMilliseconds
    if ($taskStartup -lt 0) { $taskStartup += [TimeSpan]::FromDays(1).TotalMilliseconds }
    $taskOrigin = 'cmd-entry-clock-10ms'
}
$taskRecords = [Collections.Generic.List[string]]::new()
$taskTraceWriter = $null
$taskTracePath = $null
$taskTraceDirectory = $env:SFX_TIMING_DIRECTORY
$taskPresentation = 'quiet'
$taskPolicyReceived = $false
$taskExit = 4
$taskNativeDuration = 0.0
$taskSelectionDuration = 0.0

function Save-Timing([string]$line) {
    $taskRecords.Add($line)
    if ($null -ne $script:taskTraceWriter) {
        try { $script:taskTraceWriter.WriteLine($line) }
        catch {
            [Console]::Error.WriteLine('SFX_TIMING_SINK_UNAVAILABLE: ' + $_.Exception.Message)
            $script:taskTraceWriter.Dispose(); $script:taskTraceWriter = $null; $script:taskTracePath = $null
        }
    }
}
function Open-TimingFile {
    try {
        if (-not $script:taskTraceDirectory) { $script:taskTraceDirectory = Join-Path $env:LOCALAPPDATA 'sfx/observations' }
        $taskDirectory = $script:taskTraceDirectory
        if (-not [IO.Path]::IsPathRooted($taskDirectory)) { $taskDirectory = Join-Path (Get-Location) $taskDirectory }
        $taskDirectory = [IO.Path]::GetFullPath($taskDirectory)
        [IO.Directory]::CreateDirectory($taskDirectory) | Out-Null
        $script:taskTracePath = Join-Path $taskDirectory ('command-' + [Guid]::NewGuid().ToString('N') + '.ndjson')
        $script:taskTraceWriter = [IO.StreamWriter]::new($script:taskTracePath, $false, [Text.UTF8Encoding]::new($false))
        $script:taskTraceWriter.AutoFlush = $true
        foreach ($line in $taskRecords) { $script:taskTraceWriter.WriteLine($line) }
    } catch {
        [Console]::Error.WriteLine('SFX_TIMING_SINK_UNAVAILABLE: ' + $_.Exception.Message)
        $script:taskTraceWriter = $null; $script:taskTracePath = $null
    }
}
function Write-Timing($spanId, $parent, $phase, $status, $start, $duration, $self) {
    $taskRecord = [ordered]@{
        observationType = 'command-timing.v1'; clockDomain = 'launcher'; processId = $PID
        spanId = $spanId; parentSpanId = $parent; phase = $phase; status = $status
        clockOrigin = $taskOrigin; startedMilliseconds = [Math]::Round($start, 3)
        elapsedMilliseconds = [Math]::Round($taskStartup + $taskClock.Elapsed.TotalMilliseconds, 3)
        durationMilliseconds = [Math]::Round($duration, 3); selfMilliseconds = [Math]::Round($self, 3)
    }
    $line = ConvertTo-Json -InputObject $taskRecord -Compress
    Save-Timing $line
    if ($taskPresentation -eq 'machine') { [Console]::Error.WriteLine('SFX_TIMING ' + $line) }
}
function Quote-NativeArgument([AllowEmptyString()][string]$value) {
    # Windows CRT quoting; no shell evaluates the resulting command line.
    $escaped = [regex]::Replace($value, '(\\*)"', '$1$1\"')
    '"' + [regex]::Replace($escaped, '(\\+)$', '$1$1') + '"'
}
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
        if (-not $taskTraceDirectory) { $taskTraceDirectory = $taskConfig.cli.timing.directory }
        Open-TimingFile
        $taskEntryArgs = @($taskDelivery.args | Where-Object { $_ -ne '--stdin-envelope' })
        if ($taskEntryArgs.Count -eq 0) { $taskEntryArgs = @('--config', 'kernel-host.json') }
        $taskQuoteMode = $env:SFX_CMD_INPUT_QUOTES
        if (-not $taskQuoteMode) { $taskQuoteMode = $taskConfig.cli.input.cmdSingleQuotes }
        if (-not $taskQuoteMode) { $taskQuoteMode = 'unwrap' }
        if ($taskQuoteMode -notin @('unwrap', 'literal')) { throw 'SFX_CMD_INPUT_QUOTES_INVALID: use unwrap or literal.' }
        if ($taskFromCmd -and $taskQuoteMode -eq 'unwrap') {
            for ($i = 1; $i -lt $rest.Count; $i++) {
                # Only the textual --input carrier has this compatibility rule.
                # File and stdin contents are read later and remain exact.
                if ($rest[$i - 1] -eq '--input' -and $rest[$i].Length -ge 2 -and $rest[$i].StartsWith("'") -and $rest[$i].EndsWith("'")) {
                    $rest[$i] = $rest[$i].Substring(1, $rest[$i].Length - 2)
                }
            }
        }
        $taskStart = [Diagnostics.ProcessStartInfo]::new()
        $taskStart.FileName = $taskDelivery.command
        $taskStart.WorkingDirectory = $taskDelivery.cwd
        $taskStart.UseShellExecute = $false
        $taskStart.CreateNoWindow = $true
        $taskStart.RedirectStandardError = $true
        $taskStart.StandardErrorEncoding = [Text.UTF8Encoding]::new($false)
        $taskStart.Arguments = (($taskEntryArgs + @($rest)) | ForEach-Object { Quote-NativeArgument $_ }) -join ' '
        $taskStart.EnvironmentVariables.Remove('SFX_CLI_START_TIME')
        $taskStart.EnvironmentVariables['SFX_TIMING_CAPTURE'] = '1'
        if (-not $env:SFX_TIMING -and $taskConfig.cli.timing.console) { $taskStart.EnvironmentVariables['SFX_TIMING'] = $taskConfig.cli.timing.console }
        if (-not $env:SFX_OUTPUT_PROFILE -and $taskConfig.cli.output.profile) { $taskStart.EnvironmentVariables['SFX_OUTPUT_PROFILE'] = $taskConfig.cli.output.profile }
    } finally {
        $taskSelectionDuration = $taskStartup + $taskClock.Elapsed.TotalMilliseconds - $taskConfigStart
        Write-Timing 'selection' 'launcher' 'delivery-selection' 'ended' $taskConfigStart $taskSelectionDuration $taskSelectionDuration
    }
    $taskNativeStart = $taskStartup + $taskClock.Elapsed.TotalMilliseconds
    Write-Timing 'native' 'launcher' 'native-process' 'started' $taskNativeStart 0 0
    try {
        $taskProcess = [Diagnostics.Process]::Start($taskStart)
        try {
            # stdout/stdin are inherited; only stderr is redirected, so a large
            # result or input prompt cannot deadlock two redirected pipes.
            while ($null -ne ($line = $taskProcess.StandardError.ReadLine())) {
                $record = $null
                if ($line.StartsWith('SFX_TIMING ')) {
                    try { $record = $line.Substring(11) | ConvertFrom-Json } catch { }
                }
                if ($null -ne $record -and $record.observationType -eq 'command-timing.v1') {
                    if (-not $taskPolicyReceived) {
                        $taskPolicyReceived = $true
                        $taskPresentation = $record.presentation
                        if ($taskPresentation -eq 'machine') {
                            foreach ($prior in $taskRecords) { [Console]::Error.WriteLine('SFX_TIMING ' + $prior) }
                        }
                    }
                    Save-Timing $line.Substring(11)
                    if ($taskPresentation -eq 'machine') { [Console]::Error.WriteLine($line) }
                } else { [Console]::Error.WriteLine($line) }
            }
            $taskProcess.WaitForExit()
            $taskExit = $taskProcess.ExitCode
        } finally { $taskProcess.Dispose() }
    } finally {
        $taskNativeDuration = $taskStartup + $taskClock.Elapsed.TotalMilliseconds - $taskNativeStart
        Write-Timing 'native' 'launcher' 'native-process' 'ended' $taskNativeStart $taskNativeDuration $taskNativeDuration
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    $taskExit = 4
} finally {
    if ($null -eq $taskTraceWriter -and $taskRecords.Count -le 4) { Open-TimingFile }
    $taskTotal = $taskStartup + $taskClock.Elapsed.TotalMilliseconds
    $taskSelf = [Math]::Max([double]0, $taskTotal - $taskStartup - $taskSelectionDuration - $taskNativeDuration)
    $taskStatus = if ($taskExit -eq 0) { 'completed' } else { 'failed' }
    Write-Timing 'launcher' $null 'launcher-command' $taskStatus 0 $taskTotal $taskSelf
    if ($null -ne $taskTraceWriter) { $taskTraceWriter.Dispose() }
    if ($taskPresentation -ne 'quiet' -and $taskPresentation -ne 'machine') {
        [Console]::Error.WriteLine('TIMING total ' + [Math]::Round($taskTotal, 3) + ' ms (' + $taskStatus + ')')
        if ($taskTracePath) { [Console]::Error.WriteLine('TIMING trace ' + $taskTracePath) }
    }
}
exit $taskExit
