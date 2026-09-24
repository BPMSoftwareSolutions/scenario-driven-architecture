param([Parameter(ValueFromRemainingArguments=$true)][string[]]$rest)

if ($null -eq $rest) { $rest = @() }

# Process/argv carrier. Capability meaning and timing presentation policy remain
# in the selected kernel's authority. The operator surface carries the declared
# scenario output only: the launcher forwards the kernel's SFX_OBSERVATION and
# SFX_TIMING events to the declared observability sink in memory and never
# prints them. Traces never contain argv or bodies.
$taskEntryWall = [DateTime]::Now
$taskClock = [Diagnostics.Stopwatch]::StartNew()
# An interactive PowerShell process can predate this command by hours.
# Its age is not command startup. Without the cmd entry sample, this script
# entry is the first available command boundary; pre-entry time is unmeasured.
$taskStartup = 0.0
$taskOrigin = 'powershell-script-entry'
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
$taskExit = 4
$taskNativeDuration = 0.0
$taskSelectionDuration = 0.0
$taskObservabilityUrl = $null
$taskObserving = $false
$taskObservationBatch = [Collections.Generic.List[object]]::new()
# Trace persistence is opt-in: only an explicit --trace writes the timing
# NDJSON file. SIDEFX_OBSERVE and the developer config never create files.
$taskTrace = $rest.Contains('--trace')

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
function Send-ObservationPayload([string]$url, [object[]]$events) {
    # Best effort only: a declared sink never blocks, fails or narrates the run.
    if (-not $url -or $null -eq $events -or $events.Count -eq 0) { return }
    try {
        $taskBody = ConvertTo-Json -InputObject @($events) -Compress -Depth 12
        $taskRequest = [Net.HttpWebRequest]::Create($url)
        $taskRequest.Method = 'POST'
        $taskRequest.ContentType = 'application/json'
        $taskRequest.Timeout = 800
        $taskRequest.ReadWriteTimeout = 800
        $taskBytes = [Text.Encoding]::UTF8.GetBytes($taskBody)
        $taskRequest.ContentLength = $taskBytes.Length
        $taskStream = $taskRequest.GetRequestStream()
        try { $taskStream.Write($taskBytes, 0, $taskBytes.Length) } finally { $taskStream.Dispose() }
        $taskResponse = $taskRequest.GetResponse()
        $taskResponse.Dispose()
    } catch { }
}
function Add-ObservationPayload($payload) {
    # Evidence, testimony and timing share one observation channel: the declared
    # sink. Nothing here is ever written to the operator surface.
    if ($null -eq $script:taskObservabilityUrl -or $null -eq $payload) { return }
    $script:taskObservationBatch.Add([pscustomobject]@{ kind = 'observation'; payload = $payload })
    if ($script:taskObservationBatch.Count -ge 10) { Flush-ObservationBatch }
}
function Flush-ObservationBatch {
    if ($script:taskObservationBatch.Count -eq 0) { return }
    Send-ObservationPayload $script:taskObservabilityUrl $script:taskObservationBatch
    $script:taskObservationBatch.Clear()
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
    Add-ObservationPayload ($line | ConvertFrom-Json)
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
        if ($taskTrace) { Open-TimingFile }
        # Declared developer mode: compact-only. The section binds serialization,
        # never evidence; evidence has no CLI path.
        $taskDeveloperCompact = $true
        $taskDeveloper = $taskConfig.developer
        if ($null -ne $taskDeveloper -and $taskDeveloper.compactOutput -eq $false) { $taskDeveloperCompact = $false }
        $taskObservability = $taskConfig.observability
        if ($null -ne $taskObservability -and $taskObservability.enabled -eq $true -and $taskObservability.url) {
            $taskObservabilityUrl = [string]$taskObservability.url
            # Launcher timing recorded before the sink was known joins the
            # observation channel now.
            foreach ($taskPrior in $taskRecords) {
                try { Add-ObservationPayload ($taskPrior | ConvertFrom-Json) } catch { }
            }
        }
        $taskObserving = $rest.Count -ge 2 -and $rest[0] -eq 'capability' -and $rest[1] -eq 'observe'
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
        # The delivered result is the command's output: it travels the success
        # stream so a caller can pipe, redirect, hash and diff it. Inheriting
        # stdout writes past PowerShell to the console device, which leaves
        # `sfx ... > file` empty.
        $taskStart.RedirectStandardOutput = $true
        $taskStart.StandardOutputEncoding = [Text.UTF8Encoding]::new($false)
        $taskStart.Arguments = (($taskEntryArgs + @($rest)) | ForEach-Object { Quote-NativeArgument $_ }) -join ' '
        $taskStart.EnvironmentVariables.Remove('SFX_CLI_START_TIME')
        # Timing capture is explicit: an explicit --trace or an enabled
        # observability sink requires the kernel's timing testimony. Machine
        # presentation alone never authorizes it.
        if ($taskTrace -or $null -ne $taskObservabilityUrl) { $taskStart.EnvironmentVariables['SFX_TIMING_CAPTURE'] = '1' }
        $taskStart.EnvironmentVariables['SFX_DEVELOPER_COMPACT'] = $(if ($taskDeveloperCompact) { '1' } else { '0' })
        if ($taskObserving -and $null -ne $taskObservabilityUrl -and -not $env:SIDEFX_OBSERVE) {
            $taskStart.EnvironmentVariables['SIDEFX_OBSERVE'] = '1'
        }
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
            if ($null -ne $taskObservabilityUrl) {
                Send-ObservationPayload $taskObservabilityUrl @([pscustomobject]@{
                        kind = 'run-start'; at = [DateTime]::UtcNow.ToString('o')
                        processId = $PID; nativeProcessId = $taskProcess.Id
                    })
            }
            # Both pipes are redirected, so neither may be read synchronously
            # while the other fills. Each completed asynchronous read decides
            # what happens next on this thread: stdout lines travel the success
            # stream so the result stays pipeable, stderr observation and timing
            # events stream to the declared sink, and only native diagnostics are
            # retained for the error surface.
            $taskErrorLines = [Collections.Generic.List[string]]::new()
            $taskOutRead = $taskProcess.StandardOutput.ReadLineAsync()
            $taskErrRead = $taskProcess.StandardError.ReadLineAsync()
            while ($null -ne $taskOutRead -or $null -ne $taskErrRead) {
                $taskWait = @()
                if ($null -ne $taskOutRead) { $taskWait += $taskOutRead }
                if ($null -ne $taskErrRead) { $taskWait += $taskErrRead }
                $taskReady = [Threading.Tasks.Task]::WaitAny([Threading.Tasks.Task[]]$taskWait, 250)
                if ($taskReady -lt 0) {
                    Flush-ObservationBatch
                    continue
                }
                if ($taskWait[$taskReady] -eq $taskErrRead) {
                    $errLine = $taskErrRead.GetAwaiter().GetResult()
                    if ($null -eq $errLine) { $taskErrRead = $null; continue }
                    $taskErrRead = $taskProcess.StandardError.ReadLineAsync()
                    if ($errLine.StartsWith('SFX_OBSERVATION ')) {
                        try { Add-ObservationPayload ($errLine.Substring(16) | ConvertFrom-Json) } catch { }
                    }
                    elseif ($errLine.StartsWith('SFX_TIMING ')) {
                        try {
                            $taskTiming = $errLine.Substring(11) | ConvertFrom-Json
                            Save-Timing $errLine.Substring(11)
                            Add-ObservationPayload $taskTiming
                        } catch { }
                    }
                    else { $taskErrorLines.Add($errLine) }
                } else {
                    $outLine = $taskOutRead.GetAwaiter().GetResult()
                    if ($null -eq $outLine) { $taskOutRead = $null; continue }
                    Write-Output $outLine
                    $taskOutRead = $taskProcess.StandardOutput.ReadLineAsync()
                }
            }
            Flush-ObservationBatch
            $taskProcess.WaitForExit()
            $taskExit = $taskProcess.ExitCode
            if ($null -ne $taskObservabilityUrl) {
                Send-ObservationPayload $taskObservabilityUrl @([pscustomobject]@{
                        kind = 'run-end'; at = [DateTime]::UtcNow.ToString('o')
                        processId = $PID; exitCode = $taskExit
                    })
            }
            # Only native diagnostics reach the operator error surface; the
            # declared scenario output is the whole stdout.
            foreach ($line in $taskErrorLines) {
                if ($line.Length -eq 0) { continue }
                [Console]::Error.WriteLine($line)
            }
        } finally { $taskProcess.Dispose() }
    } finally {
        $taskNativeDuration = $taskStartup + $taskClock.Elapsed.TotalMilliseconds - $taskNativeStart
        Write-Timing 'native' 'launcher' 'native-process' 'ended' $taskNativeStart $taskNativeDuration $taskNativeDuration
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    $taskExit = 4
} finally {
    if ($taskTrace -and $null -eq $taskTraceWriter) { Open-TimingFile }
    $taskTotal = $taskStartup + $taskClock.Elapsed.TotalMilliseconds
    $taskSelf = [Math]::Max([double]0, $taskTotal - $taskStartup - $taskSelectionDuration - $taskNativeDuration)
    $taskStatus = if ($taskExit -eq 0) { 'completed' } else { 'failed' }
    Write-Timing 'launcher' $null 'launcher-command' $taskStatus 0 $taskTotal $taskSelf
    Flush-ObservationBatch
    if ($null -ne $taskTraceWriter) { $taskTraceWriter.Dispose() }
}
exit $taskExit
